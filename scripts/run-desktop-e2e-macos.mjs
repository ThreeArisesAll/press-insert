import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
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
    return run("/usr/bin/osascript", ["-", processName], { capture: true, input: script }).trim();
  } catch (error) {
    const detail = [error.stdout, error.stderr].filter(Boolean).join("\n").trim();
    throw new Error(
      [
        "macOS Accessibility automation failed.",
        "Grant Accessibility access to the terminal or Codex app running this command in",
        "System Settings > Privacy & Security > Accessibility, then rerun the test.",
        detail,
      ]
        .filter(Boolean)
        .join("\n"),
    );
  }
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

function buildInsertionTarget(directory) {
  const executablePath = join(directory, "PressInsertInsertionTarget");
  run("xcrun", ["swiftc", insertionTargetSource, "-framework", "AppKit", "-o", executablePath]);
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
  const script = `
on run argv
  set targetPid to item 1 of argv as integer
  tell application "System Events"
    set targetProcess to first application process whose unix id is targetPid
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

  return run("/usr/bin/osascript", ["-", processId.toString()], { capture: true, input: script }).trim();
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

function isInsertionTargetFrontmost(processId) {
  return runInsertionTargetScript(processId, `    return frontmost of targetProcess`) === "true";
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

function launchApp(executablePath, insertionTargetProcessId) {
  const child = spawn(executablePath, [], {
    cwd: projectRoot,
    env: {
      ...process.env,
      PRESSINSERT_DESKTOP_E2E: "1",
      PRESSINSERT_SHOW_MAIN_ON_START: "1",
      PRESSINSERT_SKIP_ACCESSIBILITY_PROMPT: "1",
      ...(skipDirectInsert ? {} : { PRESSINSERT_E2E_ENABLE_DIRECT_INSERT: "1" }),
      PRESSINSERT_E2E_TARGET_PID: insertionTargetProcessId.toString(),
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

function launchInsertionTarget(executablePath) {
  return spawn(executablePath, [], { cwd: projectRoot, stdio: ["ignore", "pipe", "pipe"] });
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

  if (!skipBuild) {
    run("npx", ["tauri", "build", "--debug", "--bundles", "app", "--config", e2eConfigPath]);
  }

  const appPath = findE2eApp();
  const executableName = plistValue(appPath, "CFBundleExecutable");
  const executablePath = join(appPath, "Contents", "MacOS", executableName);
  const databasePath = join(appDataDirectory, "pi.db");
  const runId = Date.now().toString();
  const libraryName = `E2E Library ${runId}`;
  const firstContent = `E2E first content ${runId}`;
  const secondContent = `E2E persisted content ${runId}`;
  const firstAlias = "MiXeD-Intro";
  const secondAlias = "OutRo_2";
  const clipboardSentinel = `E2E clipboard sentinel ${runId}`;
  const insertionTargetDirectory = mkdtempSync(join(tmpdir(), "pressinsert-e2e-target-"));
  const insertionTargetExecutable = buildInsertionTarget(insertionTargetDirectory);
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

  quitExistingE2eApp();
  await sleep(500);
  rmSync(appDataDirectory, { recursive: true, force: true });

  try {
    originalInputSource = run(inputSourceController, [], { capture: true }).trim();
    run(inputSourceController, ["--ascii"], { capture: true });

    insertionTarget = launchInsertionTarget(insertionTargetExecutable);
    await waitFor("the native insertion target", () => {
      if (insertionTarget.exitCode !== null) {
        throw new Error(`Insertion target exited early with code ${insertionTarget.exitCode}`);
      }
      prepareInsertionTarget(insertionTarget.pid);
      return true;
    });

    app = launchApp(executablePath, insertionTarget.pid);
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
    app = launchApp(executablePath, insertionTarget.pid);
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

    const verifyNativeInsertion = async (label, expectedText, invoke) => {
      const caseClipboardSentinel = `${clipboardSentinel} ${label}`;
      prepareInsertionTarget(insertionTarget.pid);
      writeClipboardText(caseClipboardSentinel);
      await invoke();
      await waitFor(`${label} text insertion into the independent native target`, () => {
        assertAppRunning(app);
        const actualText = readInsertionTargetText(insertionTarget.pid);
        if (actualText !== expectedText) {
          throw new Error(`expected ${JSON.stringify(expectedText)}, received ${JSON.stringify(actualText)}`);
        }
        return true;
      });
      await waitFor(`${label} focus restoration to the independent native target`, () =>
        isInsertionTargetFrontmost(insertionTarget.pid),
      );
      await waitFor(`${label} original clipboard restoration`, () => readClipboardText() === caseClipboardSentinel);
    };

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

    if (!skipDirectInsert) {
      for (const prefix of ["*-", "--", "=-"]) {
        await verifyNativeInsertion(`Direct Insert ${prefix} prefix`, secondContent, async () => {
          typeDirectInsertExpression(keySender, insertionTarget.pid, `${prefix}${secondRapidId}`);
        });
      }
    }

    assertAppRunning(app);
    console.log(
      [
        "Desktop E2E passed:",
        `- launched ${basename(appPath)} with isolated app data`,
        `- created library "${libraryName}" and a text content through the native window`,
        "- restarted the real Tauri app and reselected the persisted library",
        "- created a second text content and verified both SQLite records",
        "- inserted Quick Insert numeric and case-insensitive mixed Rapid Alias expressions",
        "- inserted an ordered Shift+Down multi-selection with Enter",
        skipDirectInsert ?
          "- skipped Direct Insert because --skip-direct-insert was requested"
        : "- executed Direct Insert through the *-, --, and =- prefixes in the independent AppKit target",
        "- restored target focus and preserved the original text clipboard after every insertion",
      ].join("\n"),
    );
  } catch (error) {
    const appOutput = app?.output().trim();
    throw new Error([error.message, appOutput && `PressInsert output:\n${appOutput}`].filter(Boolean).join("\n"));
  } finally {
    if (app) await stopApp(app);
    if (insertionTarget) await stopApp(insertionTarget);
    if (originalInputSource) {
      try {
        run(inputSourceController, [originalInputSource], { capture: true });
      } catch (error) {
        console.error(`Failed to restore keyboard input source ${originalInputSource}: ${error.message}`);
      }
    }
    rmSync(insertionTargetDirectory, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
