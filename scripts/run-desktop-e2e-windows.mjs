import { sourceIdentity, attestBuild, verifyBuild, writeEvidence } from "./desktop-e2e-evidence.mjs";
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const projectRoot = resolve(import.meta.dirname, "..");
const bundleIdentifier = "com.press-insert.desktop.e2e";
const e2eConfigPath = join(projectRoot, "src-tauri", "tauri.e2e.conf.json");
const executablePath = join(projectRoot, "src-tauri", "target", "debug", "pressinsert-e2e.exe");
const insertionTargetScript = join(projectRoot, "scripts", "fixtures", "windows-insertion-target.ps1");
const driverScript = join(projectRoot, "scripts", "fixtures", "windows-desktop-e2e-driver.ps1");
const appDataDirectory = join(process.env.APPDATA ?? "", bundleIdentifier);
const skipBuild = process.argv.includes("--skip-build");

function run(command, args, options = {}) {
  return execFileSync(command, args, {
    cwd: projectRoot,
    encoding: "utf8",
    stdio: options.capture ? "pipe" : "inherit",
    ...options,
  });
}

function sleep(milliseconds) {
  return new Promise((resolvePromise) => setTimeout(resolvePromise, milliseconds));
}

async function waitFor(description, check, timeoutMs = 15_000) {
  const deadline = Date.now() + timeoutMs;
  let lastError;
  while (Date.now() < deadline) {
    try {
      const result = await check();
      if (result) return result;
    } catch (error) {
      lastError = error;
    }
    await sleep(150);
  }
  throw new Error(`Timed out waiting for ${description}${lastError ? `: ${lastError.message}` : ""}`);
}

function launch(command, args, environment = process.env) {
  const child = spawn(command, args, { cwd: projectRoot, env: environment, stdio: ["ignore", "pipe", "pipe"] });

  let output = "";
  child.stdout.on("data", (chunk) => {
    output = `${output}${chunk}`.slice(-12_000);
  });
  child.stderr.on("data", (chunk) => {
    output = `${output}${chunk}`.slice(-12_000);
  });
  child.output = () => output;
  return child;
}

async function stopProcess(child) {
  if (!child || child.exitCode !== null) return;
  child.kill();
  await Promise.race([
    new Promise((resolvePromise) => child.once("exit", resolvePromise)),
    sleep(3_000).then(() => {
      if (child.exitCode === null) child.kill("SIGKILL");
    }),
  ]);
}

async function main() {
  if (process.platform !== "win32") {
    throw new Error("The Windows desktop E2E harness must run on a Windows host");
  }
  if (!process.env.APPDATA) {
    throw new Error("APPDATA is unavailable; refusing to resolve the isolated E2E data directory");
  }

  const identity = sourceIdentity(projectRoot);
  if (!skipBuild) {
    run("npx.cmd", ["tauri", "build", "--debug", "--no-bundle", "--config", e2eConfigPath]);
  }
  if (!existsSync(executablePath)) {
    throw new Error(`PressInsert E2E executable does not exist: ${executablePath}`);
  }

  const build = skipBuild ? verifyBuild(executablePath, identity) : attestBuild(projectRoot, executablePath, identity);
  let evidenceStatus = "not-run";
  const runId = Date.now().toString();
  const targetWindowTitle = `PressInsert E2E Insertion Target ${runId}`;
  const libraryName = `E2E Library ${runId}`;
  const contentText = `E2E Windows insertion ${runId}`;
  const secondContentText = `E2E Windows second insertion ${runId}`;
  const clipboardSentinel = `E2E clipboard sentinel ${runId}`;
  const fixtureDirectory = mkdtempSync(join(tmpdir(), "pressinsert-e2e-file-"));
  const fileFixturePath = join(fixtureDirectory, `PressInsert E2E file ${runId}.txt`);
  const targetStatePath = join(fixtureDirectory, "active-target-hwnd");
  writeFileSync(fileFixturePath, `PressInsert E2E file payload ${runId}\n`, "utf8");
  let insertionTarget;
  let secondaryInsertionTarget;
  let app;

  rmSync(appDataDirectory, { recursive: true, force: true });

  try {
    insertionTarget = launch("powershell.exe", [
      "-NoProfile",
      "-STA",
      "-ExecutionPolicy",
      "Bypass",
      "-File",
      insertionTargetScript,
      "-WindowTitle",
      targetWindowTitle,
    ]);
    const secondaryTargetWindowTitle = `PressInsert E2E Secondary Target ${runId}`;
    secondaryInsertionTarget = launch("powershell.exe", [
      "-NoProfile",
      "-STA",
      "-ExecutionPolicy",
      "Bypass",
      "-File",
      insertionTargetScript,
      "-WindowTitle",
      secondaryTargetWindowTitle,
      "-RejectFiles",
    ]);

    const targetWindowHandle = await waitFor("the independent WinForms target window", () => {
      if (insertionTarget.exitCode !== null) {
        throw new Error(`Insertion target exited early\n${insertionTarget.output()}`);
      }
      const value = run(
        "powershell.exe",
        [
          "-NoProfile",
          "-Command",
          `(Get-Process -Id ${insertionTarget.pid} -ErrorAction Stop).MainWindowHandle.ToInt64()`,
        ],
        { capture: true },
      ).trim();
      return value !== "0" ? value : "";
    });
    writeFileSync(targetStatePath, targetWindowHandle, "utf8");

    app = launch(executablePath, [], {
      ...process.env,
      PRESSINSERT_DESKTOP_E2E: "1",
      PRESSINSERT_E2E_DATA_DIR: appDataDirectory,
      PRESSINSERT_E2E_MEDIA_FILE: fileFixturePath,
      PRESSINSERT_E2E_CREDENTIAL_NAMESPACE: runId,
      PRESSINSERT_SHOW_MAIN_ON_START: "1",
      PRESSINSERT_E2E_ENABLE_DIRECT_INSERT: "1",
      PRESSINSERT_E2E_TARGET_WINDOW_HANDLE: targetWindowHandle,
      PRESSINSERT_E2E_TARGET_STATE_FILE: targetStatePath,
    });

    const result = run(
      "powershell.exe",
      [
        "-NoProfile",
        "-STA",
        "-ExecutionPolicy",
        "Bypass",
        "-File",
        driverScript,
        "-PressInsertProcessId",
        app.pid.toString(),
        "-TargetWindowTitle",
        targetWindowTitle,
        "-SecondaryTargetWindowTitle",
        secondaryTargetWindowTitle,
        "-LibraryName",
        libraryName,
        "-ContentText",
        contentText,
        "-SecondContentText",
        secondContentText,
        "-FileFixturePath",
        fileFixturePath,
        "-TargetStatePath",
        targetStatePath,
        "-ClipboardSentinel",
        clipboardSentinel,
      ],
      { capture: true },
    );
    await waitFor("the backend to report the unavailable file payload skip", () =>
      app.output().includes("All parts were skipped due to unavailable file payloads"),
    );
    evidenceStatus = "passed";
    process.stdout.write(result);
  } catch (error) {
    const commandOutput = [error.stdout, error.stderr].filter(Boolean).join("\n").trim();
    const appOutput = app?.output().trim();
    throw new Error(
      [
        error.message,
        commandOutput && `Automation output:\n${commandOutput}`,
        appOutput && `PressInsert output:\n${appOutput}`,
      ]
        .filter(Boolean)
        .join("\n"),
    );
  } finally {
    await stopProcess(app);
    await stopProcess(insertionTarget);
    await stopProcess(secondaryInsertionTarget);
    rmSync(fixtureDirectory, { recursive: true, force: true });
    console.log(`Desktop evidence: ${writeEvidence(projectRoot, build, process.platform, evidenceStatus)}`);
  }
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
