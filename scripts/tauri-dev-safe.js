import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import process from "node:process";

const MAX_RECOVERY_ATTEMPTS = 1;
const RETRY_DELAY_MS = 1200;
const DEV_PORT = 1420;
const WAIT_INTERVAL_MS = 200;
const WAIT_TIMEOUT_MS = 8000;
const APP_LOCAL_DATA_DIR = path.join(process.env.LOCALAPPDATA || "", "com.press-insert.desktop");
const WEBVIEW_DATA_DIR = path.join(APP_LOCAL_DATA_DIR, "EBWebView");

function nowStamp() {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(
    d.getMinutes(),
  )}${pad(d.getSeconds())}`;
}

function shouldRecoverFromHeapCorruption(logChunk) {
  if (!logChunk) return false;
  const text = String(logChunk).toLowerCase();
  return text.includes("status_heap_corruption") || text.includes("0xc0000374");
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function parseWindowsListeningPids(port) {
  try {
    const output = execFileSync("netstat", ["-ano", "-p", "tcp"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
    const pids = new Set();
    const lines = output.split(/\r?\n/);
    for (const line of lines) {
      const parts = line.trim().split(/\s+/);
      if (parts.length < 5) {
        continue;
      }
      const proto = parts[0].toUpperCase();
      const localAddress = parts[1];
      const state = parts[3].toUpperCase();
      const pid = Number(parts[4]);
      const localPort = Number(localAddress.split(":").pop());
      if (proto !== "TCP" || !Number.isFinite(localPort) || localPort !== port) {
        continue;
      }
      if (!state.includes("LISTEN")) {
        continue;
      }
      if (Number.isFinite(pid) && pid > 0) {
        pids.add(pid);
      }
    }
    return [...pids];
  } catch {
    return [];
  }
}

function getWindowsProcessInfo(pid) {
  try {
    const script = `Get-CimInstance Win32_Process -Filter "ProcessId = ${pid}" | Select-Object Name,CommandLine,ProcessId | ConvertTo-Json -Compress`;
    const output = execFileSync("powershell", ["-NoProfile", "-Command", script], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    }).trim();
    if (!output) {
      return null;
    }
    const parsed = JSON.parse(output);
    return Array.isArray(parsed) ? (parsed[0] ?? null) : parsed;
  } catch {
    return null;
  }
}

function listWindowsProcessesByName(imageName) {
  try {
    const script = `Get-CimInstance Win32_Process -Filter "Name = '${imageName}'" | Select-Object Name,CommandLine,ProcessId | ConvertTo-Json -Compress`;
    const output = execFileSync("powershell", ["-NoProfile", "-Command", script], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    }).trim();
    if (!output) {
      return [];
    }
    const parsed = JSON.parse(output);
    return Array.isArray(parsed) ? parsed : [parsed];
  } catch {
    return [];
  }
}

function tryKillWindowsProcessByPid(pid, reason) {
  try {
    execFileSync("taskkill", ["/PID", String(pid), "/T", "/F"], { stdio: ["ignore", "pipe", "pipe"] });
    console.warn(`[tauri-dev-safe] Terminated ${reason} (PID ${pid}).`);
    return true;
  } catch {
    return false;
  }
}

function tryKillWindowsProcessByImage(imageName, reason) {
  try {
    execFileSync("taskkill", ["/IM", imageName, "/T", "/F"], { stdio: ["ignore", "pipe", "pipe"] });
    console.warn(`[tauri-dev-safe] Terminated ${reason}.`);
    return true;
  } catch {
    return false;
  }
}

function repoPathForMatch() {
  return process.cwd().toLowerCase().replaceAll("\\", "/");
}

async function waitUntil(predicate, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) {
      return true;
    }
    await sleep(WAIT_INTERVAL_MS);
  }
  return predicate();
}

function runTauriDevOnce() {
  return new Promise((resolve, reject) => {
    const spawnOptions = { cwd: process.cwd(), env: process.env, stdio: ["inherit", "pipe", "pipe"] };

    let child;
    try {
      if (process.platform === "win32") {
        const cmd = process.env.ComSpec || "cmd.exe";
        child = spawn(cmd, ["/d", "/s", "/c", "tauri dev"], spawnOptions);
      } else {
        child = spawn("tauri", ["dev"], spawnOptions);
      }
    } catch (error) {
      reject(error);
      return;
    }

    let sawHeapCorruption = false;

    child.stdout.on("data", (chunk) => {
      process.stdout.write(chunk);
      if (shouldRecoverFromHeapCorruption(chunk)) {
        sawHeapCorruption = true;
      }
    });

    child.stderr.on("data", (chunk) => {
      process.stderr.write(chunk);
      if (shouldRecoverFromHeapCorruption(chunk)) {
        sawHeapCorruption = true;
      }
    });

    child.on("error", (error) => {
      reject(error);
    });

    child.on("close", (code, signal) => {
      resolve({ code, signal, sawHeapCorruption });
    });
  });
}

function cleanupDevPortWindows() {
  const pids = parseWindowsListeningPids(DEV_PORT);
  if (pids.length === 0) {
    return;
  }

  const repoPath = repoPathForMatch();
  for (const pid of pids) {
    if (pid === process.pid) {
      continue;
    }
    const info = getWindowsProcessInfo(pid);
    const processName = String(info?.Name ?? "").toLowerCase();
    const commandLine = String(info?.CommandLine ?? "")
      .toLowerCase()
      .replaceAll("\\", "/");
    const looksLikeVite = processName.includes("node") && commandLine.includes("vite");
    const belongsToThisRepo = commandLine.includes(repoPath);

    if (looksLikeVite && belongsToThisRepo) {
      tryKillWindowsProcessByPid(pid, `stale Vite process on port ${DEV_PORT}`);
    }
  }
}

function cleanupPressInsertProcessesWindows() {
  tryKillWindowsProcessByImage("press-insert.exe", "stale press-insert.exe process");
}

function cleanupAppWebViewProcessesWindows() {
  const appDataMatch = APP_LOCAL_DATA_DIR.toLowerCase().replaceAll("\\", "/");
  const processes = listWindowsProcessesByName("msedgewebview2.exe");

  for (const processInfo of processes) {
    const commandLine = String(processInfo.CommandLine ?? "")
      .toLowerCase()
      .replaceAll("\\", "/");
    const pid = Number(processInfo.ProcessId);
    if (!Number.isFinite(pid) || pid <= 0) {
      continue;
    }
    if (!commandLine.includes(appDataMatch)) {
      continue;
    }
    tryKillWindowsProcessByPid(pid, "Press Insert WebView2 helper");
  }
}

async function waitForWindowsFileRelease(targetPath, timeoutMs) {
  return waitUntil(() => {
    try {
      if (!fs.existsSync(targetPath)) {
        return true;
      }
      fs.accessSync(targetPath, fs.constants.R_OK | fs.constants.W_OK);
      return true;
    } catch {
      return false;
    }
  }, timeoutMs);
}

async function tryResetWebViewDataWindows() {
  if (!process.env.LOCALAPPDATA) {
    console.error("[tauri-dev-safe] LOCALAPPDATA is missing; skip WebView2 reset and continue retry.");
    return true;
  }

  if (!fs.existsSync(WEBVIEW_DATA_DIR)) {
    console.warn("[tauri-dev-safe] WebView2 data directory not found; skip reset and continue retry.");
    return true;
  }

  cleanupAppWebViewProcessesWindows();
  const released = await waitForWindowsFileRelease(WEBVIEW_DATA_DIR, WAIT_TIMEOUT_MS);
  if (!released) {
    console.error("[tauri-dev-safe] WebView2 data directory remained locked after process cleanup.");
    return false;
  }

  const backupDir = `${WEBVIEW_DATA_DIR}.backup-${nowStamp()}`;

  try {
    fs.renameSync(WEBVIEW_DATA_DIR, backupDir);
    console.warn(`[tauri-dev-safe] Backed up WebView2 data to: ${backupDir}`);
    return true;
  } catch (error) {
    console.error(`[tauri-dev-safe] Failed to reset WebView2 data: ${String(error)}`);
    return false;
  }
}

async function recoverFromHeapCorruptionWindows(attempt) {
  console.warn(`[tauri-dev-safe] Detected STATUS_HEAP_CORRUPTION on attempt ${attempt + 1}. Starting auto-recovery...`);
  cleanupPressInsertProcessesWindows();
  cleanupAppWebViewProcessesWindows();
  cleanupDevPortWindows();
  const resetOk = await tryResetWebViewDataWindows();
  await sleep(RETRY_DELAY_MS);
  return resetOk;
}

async function preflightCleanupWindows() {
  cleanupPressInsertProcessesWindows();
  cleanupDevPortWindows();
  await sleep(250);
}

async function main() {
  let attempt = 0;

  if (process.platform === "win32") {
    await preflightCleanupWindows();
  }

  while (true) {
    const result = await runTauriDevOnce();
    const code = typeof result.code === "number" ? result.code : 1;

    if (!result.signal && code === 0) {
      process.exit(0);
      return;
    }

    const canRecover = process.platform === "win32" && result.sawHeapCorruption && attempt < MAX_RECOVERY_ATTEMPTS;

    if (!canRecover) {
      if (result.signal) {
        process.kill(process.pid, result.signal);
        return;
      }
      process.exit(code);
      return;
    }

    const recovered = await recoverFromHeapCorruptionWindows(attempt);
    attempt += 1;

    if (!recovered) {
      process.exit(code);
      return;
    }

    console.warn(`[tauri-dev-safe] Retrying tauri dev (${attempt + 1}/${MAX_RECOVERY_ATTEMPTS + 1})...`);
  }
}

main().catch((error) => {
  console.error(`[tauri-dev-safe] Unexpected failure: ${String(error)}`);
  process.exit(1);
});
