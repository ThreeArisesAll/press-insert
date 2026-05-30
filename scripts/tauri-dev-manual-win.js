import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import process from "node:process";

const DEV_PORT = 1420;
const WAIT_INTERVAL_MS = 200;
const PORT_WAIT_TIMEOUT_MS = 15000;
const FILE_RELEASE_TIMEOUT_MS = 8000;
const RUST_RESTART_DEBOUNCE_MS = 350;
const DEV_BACKEND_QUIT_ARG = "--dev-backend-quit";
const DEV_BACKEND_QUIT_TIMEOUT_MS = 4000;

if (process.platform !== "win32") {
  console.error("[tauri-dev-manual-win] This runner is Windows-only.");
  process.exit(1);
}

const REPO_ROOT = process.cwd();
const SRC_TAURI_ROOT = path.join(REPO_ROOT, "src-tauri");
const TARGET_EXE_PATH = path.join(SRC_TAURI_ROOT, "target", "debug", "press-insert.exe");
const TARGET_EXE_MATCH = TARGET_EXE_PATH.toLowerCase().replaceAll("\\", "/");
const APP_LOCAL_DATA_DIR = path.join(process.env.LOCALAPPDATA || "", "com.press-insert.desktop");

let viteChild = null;
let rustChild = null;
let rustWatchers = [];
let restartTimer = null;
let restartInFlight = false;
let restartQueued = false;
let pendingRestartReason = "queued";
let shuttingDown = false;
const expectedRustExitPids = new Set();

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function normalizePath(value) {
  return String(value || "")
    .toLowerCase()
    .replaceAll("\\", "/");
}

function runPowerShell(script, options = {}) {
  return execFileSync("powershell", ["-NoProfile", "-Command", script], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    ...options,
  }).trim();
}

function parseWindowsListeningPids(port) {
  try {
    const output = execFileSync("netstat", ["-ano", "-p", "tcp"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
    const pids = new Set();
    for (const line of output.split(/\r?\n/)) {
      const parts = line.trim().split(/\s+/);
      if (parts.length < 5) continue;
      const proto = parts[0].toUpperCase();
      const localAddress = parts[1];
      const state = parts[3].toUpperCase();
      const pid = Number(parts[4]);
      const localPort = Number(localAddress.split(":").pop());
      if (proto !== "TCP" || !Number.isFinite(localPort) || localPort !== port) continue;
      if (!state.includes("LISTEN")) continue;
      if (Number.isFinite(pid) && pid > 0) pids.add(pid);
    }
    return [...pids];
  } catch {
    return [];
  }
}

function getWindowsProcessInfo(pid) {
  try {
    const script = `Get-CimInstance Win32_Process -Filter "ProcessId = ${pid}" | Select-Object Name,CommandLine,ExecutablePath,ProcessId | ConvertTo-Json -Compress`;
    const output = runPowerShell(script);
    if (!output) return null;
    const parsed = JSON.parse(output);
    return Array.isArray(parsed) ? (parsed[0] ?? null) : parsed;
  } catch {
    return null;
  }
}

function listWindowsProcessesByName(imageName) {
  try {
    const script = `Get-CimInstance Win32_Process -Filter "Name = '${imageName}'" | Select-Object Name,CommandLine,ExecutablePath,ProcessId | ConvertTo-Json -Compress`;
    const output = runPowerShell(script);
    if (!output) return [];
    const parsed = JSON.parse(output);
    return Array.isArray(parsed) ? parsed : [parsed];
  } catch {
    return [];
  }
}

function tryKillWindowsProcessByPid(pid, reason) {
  try {
    execFileSync("taskkill", ["/PID", String(pid), "/T", "/F"], { stdio: ["ignore", "pipe", "pipe"] });
    console.warn(`[tauri-dev-manual-win] Terminated ${reason} (PID ${pid}).`);
    return true;
  } catch {
    return false;
  }
}

function cleanupDevPortWindows() {
  const repoPath = normalizePath(REPO_ROOT);
  const pids = parseWindowsListeningPids(DEV_PORT);
  for (const pid of pids) {
    if (pid === process.pid) continue;
    const info = getWindowsProcessInfo(pid);
    const processName = normalizePath(info?.Name ?? "");
    const commandLine = normalizePath(info?.CommandLine ?? "");
    const looksLikeVite = processName.includes("node") && commandLine.includes("vite");
    const belongsToRepo = commandLine.includes(repoPath);
    if (looksLikeVite && belongsToRepo) {
      tryKillWindowsProcessByPid(pid, `stale Vite process on port ${DEV_PORT}`);
    }
  }
}

function cleanupRepoPressInsertProcessesWindows() {
  const processes = listWindowsProcessesByName("press-insert.exe");
  for (const processInfo of processes) {
    const pid = Number(processInfo.ProcessId);
    if (!Number.isFinite(pid) || pid <= 0) continue;
    const exePath = normalizePath(processInfo.ExecutablePath ?? "");
    if (exePath !== TARGET_EXE_MATCH) continue;
    tryKillWindowsProcessByPid(pid, "repo-local press-insert.exe process");
  }
}

function cleanupRepoWebViewProcessesWindows() {
  const appDataMatch = normalizePath(APP_LOCAL_DATA_DIR);
  if (!appDataMatch) return;
  const processes = listWindowsProcessesByName("msedgewebview2.exe");
  for (const processInfo of processes) {
    const pid = Number(processInfo.ProcessId);
    if (!Number.isFinite(pid) || pid <= 0) continue;
    const commandLine = normalizePath(processInfo.CommandLine ?? "");
    if (!commandLine.includes(appDataMatch)) continue;
    tryKillWindowsProcessByPid(pid, "repo-local WebView2 helper");
  }
}

async function waitUntil(predicate, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return true;
    await sleep(WAIT_INTERVAL_MS);
  }
  return predicate();
}

async function waitForWindowsFileRelease(targetPath, timeoutMs) {
  return waitUntil(() => {
    try {
      if (!fs.existsSync(targetPath)) return true;
      fs.accessSync(targetPath, fs.constants.R_OK | fs.constants.W_OK);
      return true;
    } catch {
      return false;
    }
  }, timeoutMs);
}

function isPidRunning(pid) {
  if (!pid) return false;
  try {
    runPowerShell(`Get-Process -Id ${pid} -ErrorAction Stop | Out-Null`);
    return true;
  } catch {
    return false;
  }
}

function requestRepoLocalDevBackendQuit() {
  if (!fs.existsSync(TARGET_EXE_PATH)) {
    return false;
  }

  try {
    execFileSync(TARGET_EXE_PATH, [DEV_BACKEND_QUIT_ARG], {
      cwd: REPO_ROOT,
      env: process.env,
      stdio: ["ignore", "pipe", "pipe"],
      timeout: DEV_BACKEND_QUIT_TIMEOUT_MS,
      windowsHide: true,
    });
    console.warn("[tauri-dev-manual-win] Requested dev-only backend quit via secondary instance.");
    return true;
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    console.warn(`[tauri-dev-manual-win] Dev-only backend quit request failed: ${detail}`);
    return false;
  }
}

async function stopRustApp(reason) {
  const child = rustChild;
  rustChild = null;

  if (!child) {
    cleanupRepoPressInsertProcessesWindows();
    cleanupRepoWebViewProcessesWindows();
    await waitForWindowsFileRelease(TARGET_EXE_PATH, FILE_RELEASE_TIMEOUT_MS);
    return;
  }

  console.warn(`[tauri-dev-manual-win] Stopping Rust app (${reason})...`);
  expectedRustExitPids.add(child.pid);
  const requestedBackendQuit = requestRepoLocalDevBackendQuit();

  const gracefulExit = await waitUntil(() => !isPidRunning(child.pid), requestedBackendQuit ? 2500 : 750);
  if (!gracefulExit) {
    tryKillWindowsProcessByPid(child.pid, "manual Rust runner process tree");
  }

  cleanupRepoPressInsertProcessesWindows();
  cleanupRepoWebViewProcessesWindows();

  const released = await waitForWindowsFileRelease(TARGET_EXE_PATH, FILE_RELEASE_TIMEOUT_MS);
  if (!released) {
    console.warn("[tauri-dev-manual-win] target/debug/press-insert.exe remained locked after stop; continuing anyway.");
  }
}

async function waitForDevPortWindows() {
  const ready = await waitUntil(() => parseWindowsListeningPids(DEV_PORT).length > 0, PORT_WAIT_TIMEOUT_MS);
  if (!ready) {
    throw new Error(`Vite dev server did not start listening on port ${DEV_PORT} within ${PORT_WAIT_TIMEOUT_MS}ms`);
  }
}

function spawnWindowsCommand(command) {
  const cmd = process.env.ComSpec || "cmd.exe";
  return spawn(cmd, ["/d", "/s", "/c", command], { cwd: REPO_ROOT, env: process.env, stdio: "inherit" });
}

function startViteDevServer() {
  console.warn("[tauri-dev-manual-win] Starting Vite dev server via npm run dev:safe...");
  viteChild = spawnWindowsCommand("npm run dev:safe");
  viteChild.on("exit", (code, signal) => {
    const wasActive = viteChild !== null;
    viteChild = null;
    if (!wasActive || shuttingDown) return;
    console.warn(`[tauri-dev-manual-win] Vite dev server exited (code=${code ?? "null"}, signal=${signal ?? "null"}).`);
    shutdown(1);
  });
}

function startRustApp(reason) {
  console.warn(`[tauri-dev-manual-win] Starting Rust app (${reason})...`);
  const child = spawn(
    "cargo",
    ["run", "--manifest-path", "src-tauri/Cargo.toml", "--no-default-features", "--color", "always", "--"],
    { cwd: REPO_ROOT, env: process.env, stdio: "inherit" },
  );
  rustChild = child;

  child.on("exit", (code, signal) => {
    if (rustChild && rustChild.pid === child.pid) {
      rustChild = null;
    }

    if (expectedRustExitPids.has(child.pid)) {
      expectedRustExitPids.delete(child.pid);
      return;
    }

    if (shuttingDown || restartInFlight) {
      return;
    }

    console.warn(
      `[tauri-dev-manual-win] Rust app exited (code=${code ?? "null"}, signal=${
        signal ?? "null"
      }). Waiting for next source change.`,
    );
  });
}

function shouldRestartForPath(relativePath) {
  const normalized = normalizePath(relativePath);
  if (!normalized) return false;

  if (
    normalized === "target" ||
    normalized.startsWith("target/") ||
    normalized.includes("/target/") ||
    normalized.startsWith(".git/") ||
    normalized.includes("/.git/") ||
    normalized.startsWith("node_modules/") ||
    normalized.includes("/node_modules/")
  ) {
    return false;
  }

  return (
    normalized.endsWith(".rs") ||
    normalized === "cargo.toml" ||
    normalized === "cargo.lock" ||
    normalized === "build.rs" ||
    normalized === "tauri.conf.json" ||
    normalized === "tauri.windows.conf.json"
  );
}

function scheduleRustRestart(reason) {
  pendingRestartReason = reason;
  if (restartTimer) clearTimeout(restartTimer);
  restartTimer = setTimeout(() => {
    restartTimer = null;
    void restartRustApp(pendingRestartReason);
  }, RUST_RESTART_DEBOUNCE_MS);
}

async function restartRustApp(reason) {
  if (shuttingDown) return;
  if (restartInFlight) {
    restartQueued = true;
    pendingRestartReason = reason;
    return;
  }

  restartInFlight = true;
  try {
    await stopRustApp(reason);
    if (!shuttingDown) {
      startRustApp(reason);
    }
  } finally {
    restartInFlight = false;
  }

  if (restartQueued && !shuttingDown) {
    restartQueued = false;
    const queuedReason = pendingRestartReason;
    await restartRustApp(queuedReason);
  }
}

function registerRustWatchers() {
  const watcher = fs.watch(SRC_TAURI_ROOT, { recursive: true }, (_eventType, filename) => {
    if (shuttingDown) return;
    if (!filename) return;
    const relativePath = normalizePath(filename);
    if (!shouldRestartForPath(relativePath)) return;
    console.warn(`[tauri-dev-manual-win] Rust source change detected: ${relativePath}`);
    scheduleRustRestart(relativePath);
  });

  watcher.on("error", (error) => {
    console.error(`[tauri-dev-manual-win] Rust watcher error: ${String(error)}`);
  });

  rustWatchers.push(watcher);
}

async function shutdown(exitCode = 0) {
  if (shuttingDown) return;
  shuttingDown = true;

  if (restartTimer) {
    clearTimeout(restartTimer);
    restartTimer = null;
  }

  for (const watcher of rustWatchers) {
    try {
      watcher.close();
    } catch {
      // noop
    }
  }
  rustWatchers = [];

  await stopRustApp("runner shutdown");

  if (viteChild?.pid) {
    tryKillWindowsProcessByPid(viteChild.pid, "Vite dev server process tree");
    viteChild = null;
  }

  process.exit(exitCode);
}

async function preflightCleanupWindows() {
  cleanupRepoPressInsertProcessesWindows();
  cleanupRepoWebViewProcessesWindows();
  cleanupDevPortWindows();
  await sleep(250);
}

process.on("SIGINT", () => {
  void shutdown(0);
});
process.on("SIGTERM", () => {
  void shutdown(0);
});

async function main() {
  console.warn("[tauri-dev-manual-win] Windows manual dev runner starting...");
  await preflightCleanupWindows();
  startViteDevServer();
  await waitForDevPortWindows();
  registerRustWatchers();
  startRustApp("initial start");
}

main().catch(async (error) => {
  console.error(`[tauri-dev-manual-win] Unexpected failure: ${String(error)}`);
  await shutdown(1);
});
