import { sourceIdentity, attestBuild, verifyBuild, writeEvidence } from "./desktop-e2e-evidence.mjs";
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";

const projectRoot = resolve(import.meta.dirname, "..");
const bundleIdentifier = "com.press-insert.desktop.e2e";
const e2eConfigPath = join(projectRoot, "src-tauri", "tauri.e2e.conf.json");
const bundleDirectory = join(projectRoot, "src-tauri", "target", "debug", "bundle", "macos");
const appDataDirectory = join(homedir(), "Library", "Application Support", bundleIdentifier);
const insertionTargetSource = join(projectRoot, "scripts", "fixtures", "macos-insertion-target.swift");
const inputSourceControllerSource = join(projectRoot, "scripts", "fixtures", "macos-input-source.swift");
const keySenderSource = join(projectRoot, "scripts", "fixtures", "macos-key-sender.swift");
const skipBuild = process.argv.includes("--skip-build");
const skipDirectInsert = process.argv.includes("--skip-direct-insert");
const insertionTargetProcessNames = new Map();
const insertionTargetBundleIdentifiers = new Map();

function run(command, args, options = {}) {
  return execFileSync(command, args, {
    cwd: projectRoot,
    encoding: "utf8",
    stdio: options.capture ? "pipe" : "inherit",
    ...options,
  });
}

function plistValue(appPath, key) {
  return run("/usr/libexec/PlistBuddy", ["-c", `Print :${key}`, join(appPath, "Contents", "Info.plist")], {
    capture: true,
  }).trim();
}

function findE2eApp() {
  if (!existsSync(bundleDirectory)) {
    throw new Error(`E2E bundle directory does not exist: ${bundleDirectory}`);
  }

  const appPath = readdirSync(bundleDirectory)
    .filter((entry) => entry.endsWith(".app"))
    .map((entry) => join(bundleDirectory, entry))
    .find((candidate) => plistValue(candidate, "CFBundleIdentifier") === bundleIdentifier);

  if (!appPath) {
    throw new Error(`No ${bundleIdentifier} app bundle found in ${bundleDirectory}`);
  }
  return appPath;
}

function quitExistingE2eApp() {
  try {
    run("osascript", ["-e", `tell application id "${bundleIdentifier}" to quit`], { capture: true });
  } catch {
    // No existing E2E app is the normal case.
  }
}

function sleep(milliseconds) {
  return new Promise((resolvePromise) => setTimeout(resolvePromise, milliseconds));
}

async function waitFor(description, check, timeoutMs = 15_000) {
  const deadline = Date.now() + timeoutMs;
  let lastError;
  while (Date.now() < deadline) {
    try {
      if (await check()) return;
    } catch (error) {
      lastError = error;
    }
    await sleep(150);
  }
  throw new Error(`Timed out waiting for ${description}${lastError ? `: ${lastError.message}` : ""}`);
}

function queryScalar(databasePath, sql) {
  return run("/usr/bin/sqlite3", ["-batch", "-noheader", databasePath, sql], { capture: true }).trim();
}

function sqlString(value) {
  return `'${value.replaceAll("'", "''")}'`;
}

function runAccessibilityScript(processName, steps) {
  const script = `
on findDomElement(targetWindow, targetId)
  tell application "System Events"
    repeat 100 times
      set candidates to entire contents of targetWindow
      repeat with candidate in candidates
        try
          if value of attribute "AXDOMIdentifier" of candidate is targetId then return contents of candidate
        end try
      end repeat
      delay 0.1
    end repeat
  end tell
  error "Timed out waiting for DOM accessibility identifier: " & targetId
end findDomElement

on pressDomElement(targetWindow, targetId)
  set targetElement to my findDomElement(targetWindow, targetId)
  tell application "System Events" to perform action "AXPress" of targetElement
end pressDomElement

on setDomElementValue(targetWindow, targetId, targetValue)
  set targetElement to my findDomElement(targetWindow, targetId)
  tell application "System Events"
    try
      set value of attribute "AXFocused" of targetElement to true
    end try
    set value of attribute "AXValue" of targetElement to targetValue
  end tell
end setDomElementValue

on getFocusedDomElementCenter(targetProcess, targetId)
  tell application "System Events"
    repeat 100 times
      set targetElement to value of attribute "AXFocusedUIElement" of targetProcess
      try
        if value of attribute "AXDOMIdentifier" of targetElement is targetId then
          set targetPosition to value of attribute "AXPosition" of targetElement
          set targetSize to value of attribute "AXSize" of targetElement
          set centerX to (item 1 of targetPosition) + ((item 1 of targetSize) / 2)
          set centerY to (item 2 of targetPosition) + ((item 2 of targetSize) / 2)
          return (centerX as string) & "," & (centerY as string)
        end if
      end try
      delay 0.1
    end repeat
  end tell
  error "Timed out waiting for focused DOM accessibility identifier: " & targetId
end getFocusedDomElementCenter

on run argv
  set targetProcessName to item 1 of argv
  tell application "System Events"
    if not UI elements enabled then error "Accessibility access is disabled for the terminal running this command"
    set matchingProcesses to every application process whose name is targetProcessName
    if (count of matchingProcesses) is not 1 then error "Expected exactly one isolated PressInsert E2E process"
    set targetProcess to item 1 of matchingProcesses
    set value of attribute "AXEnhancedUserInterface" of targetProcess to true
    set frontmost of targetProcess to true
    repeat 100 times
      if exists window 1 of targetProcess then exit repeat
      delay 0.1
    end repeat
    if not (exists window 1 of targetProcess) then error "PressInsert window did not become available"
    set targetWindow to window 1 of targetProcess
    tell targetProcess
${steps}
    end tell
  end tell
end run
`;

  try {
    return run("/usr/bin/osascript", ["-", processName], { capture: true, input: script, timeout: 20_000 }).trim();
  } catch (error) {
    const detail = [error.stdout, error.stderr].filter(Boolean).join("\n").trim();
    const timedOut = error.signal === "SIGTERM";
    throw new Error(
      [
        timedOut ? "macOS Accessibility automation timed out." : "macOS Accessibility automation failed.",
        timedOut ?
          "The WebView accessibility tree did not respond within 20 seconds."
        : "Grant Accessibility access to the terminal or Codex app running this command in",
        !timedOut && "System Settings > Privacy & Security > Accessibility, then rerun the test.",
        detail,
      ]
        .filter(Boolean)
        .join("\n"),
    );
  }
}

function getFocusedDomElementCenter(processName, targetId) {
  const result = runAccessibilityScript(
    processName,
    `      return my getFocusedDomElementCenter(targetProcess, "${targetId}")`,
  );
  const [x, y] = result.split(",").map(Number);
  if (!Number.isFinite(x) || !Number.isFinite(y)) {
    throw new Error(`Invalid focused accessibility coordinates for ${targetId}: ${JSON.stringify(result)}`);
  }
  return { x, y };
}

function clickAt(keySender, position, options = []) {
  run(keySender, ["--click", position.x.toString(), position.y.toString(), ...options], { capture: true });
}

function typeQuickInsertExpression(keySender, processName, expression) {
  runAccessibilityScript(
    processName,
    `      set frontmost of targetProcess to true
      delay 0.2`,
  );
  run(keySender, [expression], { capture: true });
}

function pressEnter(keySender, processName) {
  runAccessibilityScript(processName, `      set frontmost of targetProcess to true`);
  run(keySender, ["", "--enter"], { capture: true });
}

function buildInsertionTarget(directory, executableName, bundleIdentifier) {
  if (!/^[A-Za-z0-9]+$/.test(executableName) || !/^[a-z0-9.-]+$/.test(bundleIdentifier)) {
    throw new Error("Insertion target bundle metadata must use safe fixed identifiers");
  }
  const bundlePath = join(directory, `${executableName}.app`);
  const contentsPath = join(bundlePath, "Contents");
  const macOSPath = join(contentsPath, "MacOS");
  mkdirSync(macOSPath, { recursive: true });
  const executablePath = join(macOSPath, executableName);
  run("xcrun", ["swiftc", insertionTargetSource, "-framework", "AppKit", "-o", executablePath]);
  writeFileSync(
    join(contentsPath, "Info.plist"),
    `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleExecutable</key>
  <string>${executableName}</string>
  <key>CFBundleIdentifier</key>
  <string>${bundleIdentifier}</string>
  <key>CFBundleName</key>
  <string>${executableName}</string>
  <key>CFBundlePackageType</key>
  <string>APPL</string>
</dict>
</plist>
`,
    "utf8",
  );
  return executablePath;
}

function buildInputSourceController(directory) {
  const executablePath = join(directory, "PressInsertInputSource");
  run("xcrun", ["swiftc", inputSourceControllerSource, "-framework", "Carbon", "-o", executablePath]);
  return executablePath;
}

function buildKeySender(directory) {
  const executablePath = join(directory, "PressInsertKeySender");
  run("xcrun", ["swiftc", keySenderSource, "-framework", "ApplicationServices", "-o", executablePath]);
  return executablePath;
}

function runInsertionTargetScript(processId, steps) {
  if (!Number.isInteger(processId) || processId <= 0) {
    throw new Error(`Invalid insertion target process ID: ${processId}`);
  }
  const processName = insertionTargetProcessNames.get(processId);
  if (!processName || !/^[A-Za-z0-9]+$/.test(processName)) {
    throw new Error(`Missing safe insertion target process name for PID ${processId}`);
  }
  const script = `
on run
  tell application "System Events"
    set targetProcess to application process "${processName}"
    if (unix id of targetProcess) is not ${processId} then error "Insertion target PID mismatch"
    repeat 100 times
      if exists window 1 of targetProcess then exit repeat
      delay 0.1
    end repeat
    if not (exists window 1 of targetProcess) then error "Insertion target window did not become available"
    set targetWindow to window 1 of targetProcess
    set targetTextArea to text area 1 of scroll area 1 of targetWindow
${steps}
  end tell
end run
`;

  return run("/usr/bin/osascript", ["-"], { capture: true, input: script }).trim();
}

function prepareInsertionTarget(processId) {
  runInsertionTargetScript(
    processId,
    `    set value of attribute "AXValue" of targetTextArea to ""
    set value of attribute "AXFocused" of targetTextArea to true
    set frontmost of targetProcess to true`,
  );
}

function readInsertionTargetText(processId) {
  return runInsertionTargetScript(processId, `    return value of attribute "AXValue" of targetTextArea`);
}

function readInsertionTargetTitle(processId) {
  return runInsertionTargetScript(processId, `    return name of targetWindow`);
}

function isInsertionTargetFrontmost(processId) {
  return runInsertionTargetScript(processId, `    return frontmost of targetProcess`) === "true";
}

function isProcessFrontmost(processName) {
  const script = `
tell application "System Events"
  set matchingProcesses to every application process whose name is "${processName}"
  if (count of matchingProcesses) is not 1 then return false
  return frontmost of item 1 of matchingProcesses
end tell
`;
  return run("/usr/bin/osascript", ["-"], { capture: true, input: script }).trim() === "true";
}

function pressGlobalInsertShortcut(keySender) {
  run(keySender, ["--key", "34", "--command", "--option"], { capture: true });
}

function typeDirectInsertExpression(keySender, processId, expression) {
  runInsertionTargetScript(
    processId,
    `    set frontmost of targetProcess to true
    set value of attribute "AXFocused" of targetTextArea to true
    delay 0.2`,
  );
  run(keySender, [expression, "--enter"], { capture: true });
}

function writeClipboardText(text) {
  run("/usr/bin/pbcopy", [], { capture: true, input: text });
}

function readClipboardText() {
  return run("/usr/bin/pbpaste", [], { capture: true });
}

function launchApp(executablePath, insertionTargetProcessId, targetStatePath, credentialNamespace, fileFixturePath) {
  const child = spawn(executablePath, [], {
    cwd: projectRoot,
    env: {
      ...process.env,
      PRESSINSERT_DESKTOP_E2E: "1",
      PRESSINSERT_E2E_DATA_DIR: appDataDirectory,
      PRESSINSERT_E2E_MEDIA_FILE: fileFixturePath,
      PRESSINSERT_E2E_CREDENTIAL_NAMESPACE: credentialNamespace,
      PRESSINSERT_SHOW_MAIN_ON_START: "1",
      PRESSINSERT_SKIP_ACCESSIBILITY_PROMPT: "1",
      ...(skipDirectInsert ? {} : { PRESSINSERT_E2E_ENABLE_DIRECT_INSERT: "1" }),
      PRESSINSERT_E2E_TARGET_PID: insertionTargetProcessId.toString(),
      PRESSINSERT_E2E_TARGET_STATE_FILE: targetStatePath,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });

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

function launchInsertionTarget(executablePath, windowTitle, bundleIdentifier, options = []) {
  const child = spawn(executablePath, [windowTitle, ...options], {
    cwd: projectRoot,
    stdio: ["ignore", "pipe", "pipe"],
  });
  insertionTargetProcessNames.set(child.pid, basename(executablePath));
  insertionTargetBundleIdentifiers.set(child.pid, bundleIdentifier);
  return child;
}

function writeInsertionTargetState(targetStatePath, processId) {
  const bundleIdentifier = insertionTargetBundleIdentifiers.get(processId);
  if (!bundleIdentifier) {
    throw new Error(`Missing insertion target Bundle ID for PID ${processId}`);
  }
  writeFileSync(targetStatePath, `${processId}|${bundleIdentifier}`, "utf8");
}

async function stopApp(child) {
  if (child.exitCode !== null) return;
  child.kill("SIGTERM");
  await Promise.race([
    new Promise((resolvePromise) => child.once("exit", resolvePromise)),
    sleep(3_000).then(() => {
      if (child.exitCode === null) child.kill("SIGKILL");
    }),
  ]);
}

function assertAppRunning(child) {
  if (child.exitCode !== null) {
    throw new Error(`PressInsert E2E exited early with code ${child.exitCode}\n${child.output()}`);
  }
}

async function main() {
  if (process.platform !== "darwin") {
    throw new Error("The initial desktop E2E harness currently supports macOS only");
  }

  const identity = sourceIdentity(projectRoot);
  if (!skipBuild) {
    run("npx", ["tauri", "build", "--debug", "--bundles", "app", "--config", e2eConfigPath]);
  }

  const appPath = findE2eApp();
  const executableName = plistValue(appPath, "CFBundleExecutable");
  const executablePath = join(appPath, "Contents", "MacOS", executableName);
  const build = skipBuild ? verifyBuild(executablePath, identity) : attestBuild(projectRoot, executablePath, identity);
  let evidenceStatus = "not-run";
  const databasePath = join(appDataDirectory, "pi.db");
  const runId = Date.now().toString();
  const libraryName = `E2E Library ${runId}`;
  const firstContent = `E2E first content ${runId}`;
  const secondContent = `E2E persisted content ${runId}`;
  const firstAlias = "MiXeD-Intro";
  const secondAlias = "OutRo_2";
  const clipboardSentinel = `E2E clipboard sentinel ${runId}`;
  const insertionTargetDirectory = mkdtempSync(join(tmpdir(), "pressinsert-e2e-target-"));
  const targetStatePath = join(insertionTargetDirectory, "active-target-bundle-id");
  const fileFixturePath = join(insertionTargetDirectory, `PressInsert E2E file ${runId}.txt`);
  writeFileSync(fileFixturePath, `PressInsert E2E file payload ${runId}\n`, "utf8");
  const canonicalFileFixturePath = realpathSync(fileFixturePath);
  const insertionTargetExecutable = buildInsertionTarget(
    insertionTargetDirectory,
    "PressInsertInsertionTargetA",
    "com.pressinsert.e2e.target-a",
  );
  const secondaryInsertionTargetExecutable = buildInsertionTarget(
    insertionTargetDirectory,
    "PressInsertInsertionTargetB",
    "com.pressinsert.e2e.target-b",
  );
  const inputSourceController = buildInputSourceController(insertionTargetDirectory);
  const keySender = buildKeySender(insertionTargetDirectory);
  let originalInputSource;
  let libraryId;
  let firstContentId;
  let firstRapidId;
  let secondContentId;
  let secondRapidId;
  let app;
  let insertionTarget;
  let secondaryInsertionTarget;

  quitExistingE2eApp();
  await sleep(500);
  rmSync(appDataDirectory, { recursive: true, force: true });

  try {
    originalInputSource = run(inputSourceController, [], { capture: true }).trim();
    run(inputSourceController, ["--ascii"], { capture: true });

    insertionTarget = launchInsertionTarget(
      insertionTargetExecutable,
      "PressInsert E2E Target A",
      "com.pressinsert.e2e.target-a",
    );
    await waitFor("the native insertion target", () => {
      if (insertionTarget.exitCode !== null) {
        throw new Error(`Insertion target exited early with code ${insertionTarget.exitCode}`);
      }
      prepareInsertionTarget(insertionTarget.pid);
      return true;
    });
    secondaryInsertionTarget = launchInsertionTarget(
      secondaryInsertionTargetExecutable,
      "PressInsert E2E Target B",
      "com.pressinsert.e2e.target-b",
      ["--reject-files"],
    );
    await waitFor("the secondary native insertion target", () => {
      if (secondaryInsertionTarget.exitCode !== null) {
        throw new Error(`Secondary insertion target exited early with code ${secondaryInsertionTarget.exitCode}`);
      }
      prepareInsertionTarget(secondaryInsertionTarget.pid);
      return true;
    });
    prepareInsertionTarget(insertionTarget.pid);
    writeInsertionTargetState(targetStatePath, insertionTarget.pid);

    app = launchApp(executablePath, insertionTarget.pid, targetStatePath, runId, canonicalFileFixturePath);
    await waitFor("the E2E database", () => existsSync(databasePath));
    assertAppRunning(app);
    await sleep(1_500);

    runAccessibilityScript(
      executableName,
      `      my pressDomElement(targetWindow, "desktop-e2e-create-library")
      my setDomElementValue(targetWindow, "library-name", "${libraryName}")
      my pressDomElement(targetWindow, "desktop-e2e-create-library-submit")`,
    );

    await waitFor("the custom library write", () => {
      const count = queryScalar(databasePath, `SELECT COUNT(*) FROM libraries WHERE name = ${sqlString(libraryName)};`);
      return count === "1";
    });
    libraryId = queryScalar(databasePath, `SELECT id FROM libraries WHERE name = ${sqlString(libraryName)};`);

    runAccessibilityScript(
      executableName,
      `      my pressDomElement(targetWindow, "desktop-e2e-create-content")
      my setDomElementValue(targetWindow, "desktop-e2e-create-content-text", "${firstContent}")
      my setDomElementValue(targetWindow, "desktop-e2e-create-content-rapid-alias", "${firstAlias}")
      my pressDomElement(targetWindow, "desktop-e2e-create-content-submit")`,
    );

    await waitFor("the first content write", () => {
      const count = queryScalar(
        databasePath,
        `SELECT COUNT(*) FROM contents c JOIN libraries l ON l.id = c.library_id WHERE l.name = ${sqlString(
          libraryName,
        )} AND c.text_value = ${sqlString(firstContent)};`,
      );
      return count === "1";
    });
    firstContentId = queryScalar(
      databasePath,
      `SELECT id FROM contents WHERE library_id = ${sqlString(libraryId)} AND text_value = ${sqlString(firstContent)};`,
    );
    firstRapidId = queryScalar(
      databasePath,
      `SELECT rapid_id FROM contents WHERE library_id = ${sqlString(libraryId)} AND text_value = ${sqlString(
        firstContent,
      )};`,
    );

    await stopApp(app);
    queryScalar(
      databasePath,
      "INSERT OR REPLACE INTO settings (key, value) VALUES ('window_behavior', 'always-on-top'); SELECT changes();",
    );
    app = launchApp(executablePath, insertionTarget.pid, targetStatePath, runId, canonicalFileFixturePath);
    await waitFor("the restarted desktop app", () => {
      assertAppRunning(app);
      return existsSync(databasePath);
    });
    await sleep(1_500);

    runAccessibilityScript(
      executableName,
      `      my pressDomElement(targetWindow, "desktop-e2e-library-${libraryId}")
      my pressDomElement(targetWindow, "desktop-e2e-create-content")
      my setDomElementValue(targetWindow, "desktop-e2e-create-content-text", "${secondContent}")
      my setDomElementValue(targetWindow, "desktop-e2e-create-content-rapid-alias", "${secondAlias}")
      my pressDomElement(targetWindow, "desktop-e2e-create-content-submit")`,
    );

    await waitFor("the post-restart content write", () => {
      const count = queryScalar(
        databasePath,
        `SELECT COUNT(*) FROM contents c JOIN libraries l ON l.id = c.library_id WHERE l.name = ${sqlString(
          libraryName,
        )} AND c.text_value IN (${sqlString(firstContent)}, ${sqlString(secondContent)});`,
      );
      return count === "2";
    });
    secondContentId = queryScalar(
      databasePath,
      `SELECT id FROM contents WHERE library_id = ${sqlString(libraryId)} AND text_value = ${sqlString(secondContent)};`,
    );
    const persistedAliases = queryScalar(
      databasePath,
      `SELECT rapid_alias FROM contents WHERE id IN (${sqlString(firstContentId)}, ${sqlString(
        secondContentId,
      )}) ORDER BY id;`,
    );
    secondRapidId = queryScalar(
      databasePath,
      `SELECT rapid_id FROM contents WHERE id = ${sqlString(secondContentId)};`,
    );
    const secondContentCenter = getFocusedDomElementCenter(executableName, `desktop-e2e-content-${secondContentId}`);
    run(keySender, ["--key", "119"], { capture: true });
    const firstContentCenter = getFocusedDomElementCenter(executableName, `desktop-e2e-content-${firstContentId}`);

    const verifyNativeInsertion = async (
      label,
      expectedText,
      invoke,
      targetProcessId = insertionTarget.pid,
      untouchedTargetProcessIds = [],
      useTargetOverride = true,
    ) => {
      const caseClipboardSentinel = `${clipboardSentinel} ${label}`;
      const untouchedTargetSnapshots = untouchedTargetProcessIds.map((processId) => ({
        processId,
        text: readInsertionTargetText(processId),
      }));
      if (useTargetOverride) {
        writeInsertionTargetState(targetStatePath, targetProcessId);
      } else {
        rmSync(targetStatePath, { force: true });
      }
      await sleep(150);
      prepareInsertionTarget(targetProcessId);
      writeClipboardText(caseClipboardSentinel);
      await invoke();
      await waitFor(`${label} text insertion into the independent native target`, () => {
        assertAppRunning(app);
        const actualText = readInsertionTargetText(targetProcessId);
        if (actualText !== expectedText) {
          throw new Error(`expected ${JSON.stringify(expectedText)}, received ${JSON.stringify(actualText)}`);
        }
        for (const snapshot of untouchedTargetSnapshots) {
          const untouchedText = readInsertionTargetText(snapshot.processId);
          if (untouchedText !== snapshot.text) {
            throw new Error(
              `unexpected write to target ${snapshot.processId}: expected ${JSON.stringify(snapshot.text)}, received ${JSON.stringify(untouchedText)}`,
            );
          }
        }
        return true;
      });
      await waitFor(`${label} focus restoration to the independent native target`, () =>
        isInsertionTargetFrontmost(targetProcessId),
      );
      await waitFor(`${label} original clipboard restoration`, () => readClipboardText() === caseClipboardSentinel);
    };

    clickAt(keySender, secondContentCenter);
    await sleep(250);
    clickAt(keySender, firstContentCenter);
    await sleep(250);
    clickAt(keySender, secondContentCenter, ["--command"]);
    await sleep(300);

    const commandClickExpectedText = `${firstContent} ${secondContent}`;
    await verifyNativeInsertion("ordered Command-click Enter", commandClickExpectedText, async () => {
      await sleep(300);
      pressEnter(keySender, executableName);
    });

    if (!skipDirectInsert) {
      await verifyNativeInsertion(
        "global shortcut foreground capture",
        commandClickExpectedText,
        async () => {
          pressGlobalInsertShortcut(keySender);
          await waitFor("PressInsert activation from the global shortcut", () => isProcessFrontmost(executableName));
          run(keySender, ["--key", "36"], { capture: true });
        },
        secondaryInsertionTarget.pid,
        [insertionTarget.pid],
        false,
      );
    }

    await verifyNativeInsertion("ordered selection middle-click", commandClickExpectedText, async () => {
      runAccessibilityScript(
        executableName,
        `      set frontmost of targetProcess to true
      delay 0.3`,
      );
      clickAt(keySender, firstContentCenter, ["--middle"]);
      await sleep(300);
    });

    await verifyNativeInsertion("ordered selection content-menu insert", commandClickExpectedText, async () => {
      runAccessibilityScript(
        executableName,
        `      set frontmost of targetProcess to true
      delay 0.3`,
      );
      clickAt(keySender, firstContentCenter, ["--right"]);
      await sleep(300);
      const insertMenuItemCenter = getFocusedDomElementCenter(executableName, "desktop-e2e-content-menu-insert");
      clickAt(keySender, insertMenuItemCenter);
      await sleep(300);
    });

    await verifyNativeInsertion(
      "target switch A to B",
      commandClickExpectedText,
      async () => {
        await sleep(300);
        pressEnter(keySender, executableName);
      },
      secondaryInsertionTarget.pid,
      [insertionTarget.pid],
    );

    await verifyNativeInsertion(
      "target switch B to A",
      commandClickExpectedText,
      async () => {
        await sleep(300);
        pressEnter(keySender, executableName);
      },
      insertionTarget.pid,
      [secondaryInsertionTarget.pid],
    );

    const orderedSelectionExpectedText = `${secondContent} ${firstContent}`;
    await verifyNativeInsertion("ordered multi-selection Enter", orderedSelectionExpectedText, async () => {
      runAccessibilityScript(executableName, `      set frontmost of targetProcess to true`);
      run(keySender, ["--key", "125", "--shift"], { capture: true });
      await sleep(200);
      pressEnter(keySender, executableName);
    });

    await verifyNativeInsertion("Quick Insert single token", secondContent, async () => {
      typeQuickInsertExpression(keySender, executableName, secondRapidId);
      await sleep(300);
      pressEnter(keySender, executableName);
    });

    const aliasExpression = `mixed-intro+${secondRapidId},OUTRO_2`;
    const aliasExpectedText = `${firstContent} ${secondContent} ${secondContent}`;
    await verifyNativeInsertion("Quick Insert mixed Rapid Alias expression", aliasExpectedText, async () => {
      if (persistedAliases !== `${firstAlias}\n${secondAlias}`) {
        throw new Error(`Rapid Alias persistence mismatch: ${JSON.stringify(persistedAliases)}`);
      }
      typeQuickInsertExpression(keySender, executableName, aliasExpression);
      await sleep(300);
      pressEnter(keySender, executableName);
    });

    runAccessibilityScript(
      executableName,
      `      my pressDomElement(targetWindow, "desktop-e2e-create-content")
      my pressDomElement(targetWindow, "desktop-e2e-create-content-tab-file")
      delay 0.3
      my setDomElementValue(targetWindow, "desktop-e2e-create-content-file-path", "${fileFixturePath}")
      my setDomElementValue(targetWindow, "desktop-e2e-create-content-rapid-alias", "E2E-File")
      delay 0.3
      my pressDomElement(targetWindow, "desktop-e2e-create-content-submit")`,
    );

    await waitFor("the file content write", () => {
      const count = queryScalar(
        databasePath,
        `SELECT COUNT(*) FROM contents WHERE library_id = ${sqlString(
          libraryId,
        )} AND content_type = 'file' AND file_path = ${sqlString(canonicalFileFixturePath)} AND rapid_alias = 'E2E-File';`,
      );
      return count === "1";
    });

    await verifyNativeInsertion("Quick Insert file content", `FILE:${canonicalFileFixturePath}`, async () => {
      typeQuickInsertExpression(keySender, executableName, "e2e-file");
      await sleep(300);
      pressEnter(keySender, executableName);
    });

    const mixedFileExpression = "mixed-intro+e2e-file+OUTRO_2";
    const mixedFileExpectedText = `${firstContent}FILE:${canonicalFileFixturePath}${secondContent}`;
    await verifyNativeInsertion("Quick Insert mixed text and file content", mixedFileExpectedText, async () => {
      typeQuickInsertExpression(keySender, executableName, mixedFileExpression);
      await sleep(300);
      pressEnter(keySender, executableName);
    });

    await verifyNativeInsertion(
      "Quick Insert file rejected by target",
      "",
      async () => {
        typeQuickInsertExpression(keySender, executableName, "e2e-file");
        await sleep(300);
        pressEnter(keySender, executableName);
        await waitFor(
          `the secondary target ${secondaryInsertionTarget.pid} to observe and reject the file-list paste`,
          () => {
            if (secondaryInsertionTarget.exitCode !== null) {
              throw new Error(`secondary target exited with code ${secondaryInsertionTarget.exitCode}`);
            }
            const title = readInsertionTargetTitle(secondaryInsertionTarget.pid);
            if (!title.endsWith("[file rejected]")) {
              throw new Error(`received target title ${JSON.stringify(title)}`);
            }
            return true;
          },
        );
      },
      secondaryInsertionTarget.pid,
      [insertionTarget.pid],
    );

    rmSync(fileFixturePath);
    await verifyNativeInsertion("Quick Insert missing file skipped", "", async () => {
      typeQuickInsertExpression(keySender, executableName, "e2e-file");
      await sleep(300);
      pressEnter(keySender, executableName);
    });
    await waitFor("the backend to report the unavailable file payload skip", () =>
      app.output().includes("All parts were skipped due to unavailable file payloads"),
    );

    if (!skipDirectInsert) {
      const directInsertCases = [
        { prefix: "*-", expression: secondRapidId, expectedText: secondContent },
        { prefix: "--", expression: "OUTRO_2", expectedText: secondContent },
        { prefix: "=-", expression: aliasExpression, expectedText: aliasExpectedText },
      ];
      for (const directInsertCase of directInsertCases) {
        await verifyNativeInsertion(
          `Direct Insert ${directInsertCase.prefix} prefix`,
          directInsertCase.expectedText,
          async () => {
            typeDirectInsertExpression(
              keySender,
              insertionTarget.pid,
              `${directInsertCase.prefix}${directInsertCase.expression}`,
            );
          },
        );
      }
    }

    assertAppRunning(app);
    evidenceStatus = "passed";
    console.log(
      [
        "Desktop E2E passed:",
        `- launched ${basename(appPath)} with isolated app data`,
        `- created library "${libraryName}" and a text content through the native window`,
        "- restarted the real Tauri app and reselected the persisted library",
        "- created a second text content and verified both SQLite records",
        "- inserted an ordered Command-click selection with Enter",
        "- inserted the ordered selection through a native middle click",
        "- inserted the ordered selection through the content menu",
        skipDirectInsert ?
          "- skipped global-shortcut foreground capture because --skip-direct-insert disables its native listener"
        : "- captured target B through the production global shortcut without the E2E target override",
        "- switched target focus from A to B and back to A without writing to the stale target",
        "- inserted Quick Insert numeric and case-insensitive mixed Rapid Alias expressions",
        "- inserted single and mixed text/file Quick expressions through the native file-list clipboard",
        "- completed safely when the active target rejected a file-list paste",
        "- skipped a content record whose referenced file was removed before insertion",
        "- inserted an ordered Shift+Down multi-selection with Enter",
        skipDirectInsert ?
          "- skipped Direct Insert because --skip-direct-insert was requested"
        : "- executed numeric, Rapid Alias, and mixed Direct Insert expressions through all three prefixes",
        "- restored target focus and preserved the original text clipboard after every insertion",
      ].join("\n"),
    );
  } catch (error) {
    const appOutput = app?.output().trim();
    throw new Error([error.message, appOutput && `PressInsert output:\n${appOutput}`].filter(Boolean).join("\n"));
  } finally {
    if (app) await stopApp(app);
    if (insertionTarget) await stopApp(insertionTarget);
    if (secondaryInsertionTarget) await stopApp(secondaryInsertionTarget);
    if (originalInputSource) {
      try {
        run(inputSourceController, [originalInputSource], { capture: true });
      } catch (error) {
        console.error(`Failed to restore keyboard input source ${originalInputSource}: ${error.message}`);
      }
    }
    rmSync(insertionTargetDirectory, { recursive: true, force: true });
    console.log(
      `Desktop evidence: ${writeEvidence(projectRoot, build, process.platform, evidenceStatus, { skipDirectInsert })}`,
    );
  }
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
