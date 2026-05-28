import { execFileSync, spawn } from "node:child_process";
import process from "node:process";

const DEV_PORT = 1420;
const WAIT_INTERVAL_MS = 200;
const WAIT_TIMEOUT_MS = 8000;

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
    const script = `Get-CimInstance Win32_Process -Filter "ProcessId = ${pid}" | Select-Object Name,CommandLine | ConvertTo-Json -Compress`;
    const output = execFileSync("powershell", ["-NoProfile", "-Command", script], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    }).trim();
    if (!output) {
      return null;
    }
    const parsed = JSON.parse(output);
    if (Array.isArray(parsed)) {
      return parsed[0] ?? null;
    }
    return parsed;
  } catch {
    return null;
  }
}

async function waitUntilPortFreedWindows(port, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (parseWindowsListeningPids(port).length === 0) {
      return true;
    }
    await new Promise((resolve) => setTimeout(resolve, WAIT_INTERVAL_MS));
  }
  return parseWindowsListeningPids(port).length === 0;
}

async function ensureDevPortAvailableWindows() {
  const pids = parseWindowsListeningPids(DEV_PORT);
  if (pids.length === 0) {
    return;
  }

  const repoPath = process.cwd().toLowerCase().replaceAll("\\", "/");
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

    const targetDesc = `${info?.Name ?? "unknown"} (PID ${pid})`;
    if (looksLikeVite && belongsToThisRepo) {
      console.warn(`[dev-safe] Found stale Vite process on port ${DEV_PORT}: ${targetDesc}. Terminating...`);
    } else {
      console.warn(
        `[dev-safe] Port ${DEV_PORT} is occupied by ${targetDesc}. Auto-terminating to free the dev port...`,
      );
    }

    try {
      execFileSync("taskkill", ["/PID", String(pid), "/T", "/F"], { stdio: ["ignore", "pipe", "pipe"] });
    } catch (error) {
      console.error(`[dev-safe] Failed to terminate ${targetDesc}: ${String(error)}`);
      process.exit(1);
    }
  }

  if (!(await waitUntilPortFreedWindows(DEV_PORT, WAIT_TIMEOUT_MS))) {
    console.error(`[dev-safe] Port ${DEV_PORT} is still occupied after cleanup.`);
    process.exit(1);
  }
}

function runViteDevServer() {
  const spawnOptions = { stdio: "inherit", env: process.env, cwd: process.cwd() };

  let child;
  try {
    if (process.platform === "win32") {
      const cmd = process.env.ComSpec || "cmd.exe";
      // .cmd scripts are not directly executable with spawn() on Windows.
      child = spawn(cmd, ["/d", "/s", "/c", "npm run dev"], spawnOptions);
    } else {
      child = spawn("npm", ["run", "dev"], spawnOptions);
    }
  } catch (error) {
    console.error(`[dev-safe] Failed to start dev process: ${String(error)}`);
    process.exit(1);
  }

  child.on("error", (error) => {
    console.error(`[dev-safe] Dev process launch error: ${String(error)}`);
    process.exit(1);
  });

  const forwardSignal = (signal) => {
    if (!child.killed) {
      child.kill(signal);
    }
  };

  process.on("SIGINT", () => forwardSignal("SIGINT"));
  process.on("SIGTERM", () => forwardSignal("SIGTERM"));

  child.on("exit", (code, signal) => {
    if (signal) {
      process.kill(process.pid, signal);
      return;
    }
    process.exit(code ?? 0);
  });
}

async function main() {
  if (process.platform === "win32") {
    await ensureDevPortAvailableWindows();
  }
  runViteDevServer();
}

main().catch((error) => {
  console.error(`[dev-safe] Unexpected failure: ${String(error)}`);
  process.exit(1);
});
