import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";

const projectRoot = resolve(import.meta.dirname, "../..");
const bundleIdentifier = "com.press-insert.macos-native.e2e";
const processName = "PressInsertMacNativeE2E";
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

function sleep(milliseconds) {
  return new Promise((resolvePromise) => setTimeout(resolvePromise, milliseconds));
}

async function waitFor(description, check, timeoutMs = 20_000) {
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

function runAccessibilityScript(steps) {
  const script = `
on findElement(targetProcess, targetId)
  tell application "System Events"
    repeat 80 times
      repeat with targetWindow in windows of targetProcess
        try
          set candidates to entire contents of targetWindow
          repeat with candidate in candidates
            try
              if value of attribute "AXIdentifier" of candidate is targetId then return contents of candidate
            end try
          end repeat
        end try
      end repeat
      delay 0.1
    end repeat
  end tell
  error "Timed out waiting for accessibility identifier: " & targetId
end findElement

on pressElement(targetProcess, targetId)
  set targetElement to my findElement(targetProcess, targetId)
  tell application "System Events" to perform action "AXPress" of targetElement
end pressElement

on setElementValue(targetProcess, targetId, targetValue)
  set targetElement to my findElement(targetProcess, targetId)
  tell application "System Events"
    try
      set value of attribute "AXFocused" of targetElement to true
    end try
    set value of attribute "AXValue" of targetElement to targetValue
  end tell
end setElementValue

on focusedCenter(targetProcess, targetId)
  tell application "System Events"
    repeat 80 times
      try
        set targetElement to value of attribute "AXFocusedUIElement" of targetProcess
        if value of attribute "AXIdentifier" of targetElement is targetId then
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
  error "Timed out waiting for focused accessibility identifier: " & targetId
end focusedCenter

on run argv
  set targetProcessName to item 1 of argv
  tell application "System Events"
    if not UI elements enabled then error "Accessibility access is disabled for the terminal running this command"
    set matchingProcesses to every application process whose name is targetProcessName
    if (count of matchingProcesses) is not 1 then error "Expected exactly one native PressInsert process"
    set targetProcess to item 1 of matchingProcesses
    set frontmost of targetProcess to true
${steps}
  end tell
end run
`;
  try {
    return run("/usr/bin/osascript", ["-", processName], { capture: true, input: script, timeout: 30_000 }).trim();
  } catch (error) {
    const detail = [error.stdout, error.stderr].filter(Boolean).join("\n").trim();
    throw new Error(["macOS Accessibility automation failed.", detail].filter(Boolean).join("\n"));
  }
}

function getFocusedCenter(targetId) {
  const result = runAccessibilityScript(`      return my focusedCenter(targetProcess, "${targetId}")`);
  const [x, y] = result.split(",").map(Number);
  if (!Number.isFinite(x) || !Number.isFinite(y)) throw new Error(`Invalid coordinates for ${targetId}: ${result}`);
  return { x, y };
}

function clickAt(keySender, position, options = []) {
  run(keySender, ["--click", position.x.toString(), position.y.toString(), ...options], { capture: true });
}

function buildInsertionTarget(directory, executableName, bundleIdentifierValue) {
  const bundlePath = join(directory, `${executableName}.app`);
  const macOSPath = join(bundlePath, "Contents", "MacOS");
  mkdirSync(macOSPath, { recursive: true });
  const executablePath = join(macOSPath, executableName);
  run("xcrun", ["swiftc", insertionTargetSource, "-framework", "AppKit", "-o", executablePath]);
  writeFileSync(
    join(bundlePath, "Contents", "Info.plist"),
    `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleExecutable</key><string>${executableName}</string>
<key>CFBundleIdentifier</key><string>${bundleIdentifierValue}</string>
<key>CFBundleName</key><string>${executableName}</string>
<key>CFBundlePackageType</key><string>APPL</string>
</dict></plist>`,
  );
  return executablePath;
}

function buildTool(directory, name, source, frameworks) {
  const executablePath = join(directory, name);
  run("xcrun", [
    "swiftc",
    source,
    ...frameworks.flatMap((framework) => ["-framework", framework]),
    "-o",
    executablePath,
  ]);
  return executablePath;
}

function runInsertionTargetScript(processId, steps) {
  const processNameValue = insertionTargetProcessNames.get(processId);
  const script = `
on run
  tell application "System Events"
    set targetProcess to application process "${processNameValue}"
    if (unix id of targetProcess) is not ${processId} then error "Insertion target PID mismatch"
    repeat 100 times
      if exists window 1 of targetProcess then exit repeat
      delay 0.1
    end repeat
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

function isProcessFrontmost() {
  const script = `
tell application "System Events"
  set matchingProcesses to every application process whose name is "${processName}"
  if (count of matchingProcesses) is not 1 then return false
  return frontmost of item 1 of matchingProcesses
end tell
`;
  return run("/usr/bin/osascript", ["-"], { capture: true, input: script }).trim() === "true";
}

function launchApp(executablePath, targetStatePath) {
  const child = spawn(executablePath, [], {
    env: {
      ...process.env,
      PRESSINSERT_DESKTOP_E2E: "1",
      PRESSINSERT_SHOW_MAIN_ON_START: "1",
      PRESSINSERT_SKIP_ACCESSIBILITY_PROMPT: "1",
      ...(skipDirectInsert ? {} : { PRESSINSERT_E2E_ENABLE_DIRECT_INSERT: "1" }),
      PRESSINSERT_E2E_TARGET_STATE_FILE: targetStatePath,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let output = "";
  child.stdout?.on("data", (chunk) => {
    output = `${output}${chunk}`.slice(-12_000);
  });
  child.stderr?.on("data", (chunk) => {
    output = `${output}${chunk}`.slice(-12_000);
  });
  child.output = () => output;
  return child;
}

function launchInsertionTarget(executablePath, windowTitle, bundleIdentifierValue, options = []) {
  const child = spawn(executablePath, [windowTitle, ...options], { stdio: ["ignore", "pipe", "pipe"] });
  insertionTargetProcessNames.set(child.pid, basename(executablePath));
  insertionTargetBundleIdentifiers.set(child.pid, bundleIdentifierValue);
  return child;
}

function writeInsertionTargetState(targetStatePath, processId) {
  writeFileSync(targetStatePath, `${processId}|${insertionTargetBundleIdentifiers.get(processId)}`, "utf8");
}

async function stopApp(child) {
  if (!child || child.exitCode !== null) return;
  child.kill("SIGTERM");
  await Promise.race([
    new Promise((resolvePromise) => child.once("exit", resolvePromise)),
    sleep(3_000).then(() => {
      if (child.exitCode === null) child.kill("SIGKILL");
    }),
  ]);
}

async function main() {
  if (process.platform !== "darwin") throw new Error("This desktop E2E runs on macOS");
  if (!skipBuild) run("bash", [join(projectRoot, "macos-native", "scripts", "build-app.sh"), "debug", "--e2e"]);
  const appPath = join(projectRoot, "macos-native", "dist", `${processName}.app`);
  const executablePath = join(appPath, "Contents", "MacOS", processName);
  const databasePath = join(appDataDirectory, "pi.db");
  const runId = Date.now().toString();
  const libraryName = `E2E Library ${runId}`;
  const firstContent = `E2E first content ${runId}`;
  const secondContent = `E2E persisted content ${runId}`;
  const firstAlias = "MiXeD-Intro";
  const secondAlias = "OutRo_2";
  const clipboardSentinel = `E2E clipboard sentinel ${runId}`;
  const insertionTargetDirectory = mkdtempSync(join(tmpdir(), "pressinsert-native-e2e-"));
  const targetStatePath = join(insertionTargetDirectory, "active-target");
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
  const inputSourceController = buildTool(
    insertionTargetDirectory,
    "PressInsertInputSource",
    inputSourceControllerSource,
    ["Carbon"],
  );
  const keySender = buildTool(insertionTargetDirectory, "PressInsertKeySender", keySenderSource, [
    "ApplicationServices",
  ]);
  let originalInputSource;
  let app;
  let insertionTarget;
  let secondaryInsertionTarget;

  try {
    run("osascript", ["-e", `tell application id "${bundleIdentifier}" to quit`], { capture: true });
  } catch {
    // No previous app.
  }
  await sleep(400);
  rmSync(appDataDirectory, { recursive: true, force: true });

  try {
    originalInputSource = run(inputSourceController, [], { capture: true }).trim();
    run(inputSourceController, ["--ascii"], { capture: true });
    insertionTarget = launchInsertionTarget(
      insertionTargetExecutable,
      "PressInsert E2E Target A",
      "com.pressinsert.e2e.target-a",
    );
    await waitFor("target A", () => {
      prepareInsertionTarget(insertionTarget.pid);
      return true;
    });
    secondaryInsertionTarget = launchInsertionTarget(
      secondaryInsertionTargetExecutable,
      "PressInsert E2E Target B",
      "com.pressinsert.e2e.target-b",
      ["--reject-files"],
    );
    await waitFor("target B", () => {
      prepareInsertionTarget(secondaryInsertionTarget.pid);
      return true;
    });
    prepareInsertionTarget(insertionTarget.pid);
    writeInsertionTargetState(targetStatePath, insertionTarget.pid);
    app = launchApp(executablePath, targetStatePath);
    await waitFor("the E2E database", () => existsSync(databasePath));
    await sleep(1_500);

    runAccessibilityScript(`
      my pressElement(targetProcess, "desktop-e2e-create-library")
      my setElementValue(targetProcess, "library-name", "${libraryName}")
      my pressElement(targetProcess, "desktop-e2e-create-library-submit")`);
    await waitFor(
      "the custom library",
      () => queryScalar(databasePath, `SELECT COUNT(*) FROM libraries WHERE name = ${sqlString(libraryName)};`) === "1",
    );
    const libraryId = queryScalar(databasePath, `SELECT id FROM libraries WHERE name = ${sqlString(libraryName)};`);

    runAccessibilityScript(`
      my pressElement(targetProcess, "desktop-e2e-create-content")
      my setElementValue(targetProcess, "desktop-e2e-create-content-text", "${firstContent}")
      my setElementValue(targetProcess, "desktop-e2e-create-content-rapid-alias", "${firstAlias}")
      my pressElement(targetProcess, "desktop-e2e-create-content-submit")`);
    await waitFor(
      "the first content",
      () =>
        queryScalar(databasePath, `SELECT COUNT(*) FROM contents WHERE text_value = ${sqlString(firstContent)};`) ===
        "1",
    );
    const firstContentId = queryScalar(
      databasePath,
      `SELECT id FROM contents WHERE text_value = ${sqlString(firstContent)};`,
    );
    const firstRapidId = queryScalar(databasePath, `SELECT rapid_id FROM contents WHERE id = ${firstContentId};`);

    await stopApp(app);
    queryScalar(
      databasePath,
      "INSERT OR REPLACE INTO settings (key, value) VALUES ('window_behavior', 'always-on-top');",
    );
    app = launchApp(executablePath, targetStatePath);
    await waitFor("restart", () => existsSync(databasePath) && app.exitCode === null);
    await sleep(1_500);
    runAccessibilityScript(`
      my pressElement(targetProcess, "desktop-e2e-library-${libraryId}")
      my pressElement(targetProcess, "desktop-e2e-create-content")
      my setElementValue(targetProcess, "desktop-e2e-create-content-text", "${secondContent}")
      my setElementValue(targetProcess, "desktop-e2e-create-content-rapid-alias", "${secondAlias}")
      my pressElement(targetProcess, "desktop-e2e-create-content-submit")`);
    await waitFor(
      "the second content",
      () => queryScalar(databasePath, `SELECT COUNT(*) FROM contents WHERE library_id = ${libraryId};`) === "2",
    );
    const secondContentId = queryScalar(
      databasePath,
      `SELECT id FROM contents WHERE text_value = ${sqlString(secondContent)};`,
    );
    const secondRapidId = queryScalar(databasePath, `SELECT rapid_id FROM contents WHERE id = ${secondContentId};`);
    const persistedAliases = queryScalar(
      databasePath,
      `SELECT rapid_alias FROM contents WHERE id IN (${firstContentId}, ${secondContentId}) ORDER BY id;`,
    );
    if (persistedAliases !== `${firstAlias}\n${secondAlias}`) {
      throw new Error(`Rapid Alias persistence mismatch: ${JSON.stringify(persistedAliases)}`);
    }

    const verify = async (
      label,
      expectedText,
      invoke,
      targetProcessId = insertionTarget.pid,
      untouched = [],
      useOverride = true,
    ) => {
      const sentinel = `${clipboardSentinel} ${label}`;
      const snapshots = untouched.map((processId) => ({ processId, text: readInsertionTargetText(processId) }));
      if (useOverride) writeInsertionTargetState(targetStatePath, targetProcessId);
      else rmSync(targetStatePath, { force: true });
      prepareInsertionTarget(targetProcessId);
      run("/usr/bin/pbcopy", [], { capture: true, input: sentinel });
      await invoke();
      await waitFor(label, () => {
        if (app.exitCode !== null) throw new Error(`app exited\n${app.output()}`);
        const actual = readInsertionTargetText(targetProcessId);
        if (actual !== expectedText)
          throw new Error(`expected ${JSON.stringify(expectedText)}, received ${JSON.stringify(actual)}`);
        for (const snapshot of snapshots) {
          const current = readInsertionTargetText(snapshot.processId);
          if (current !== snapshot.text) throw new Error(`stale target changed: ${current}`);
        }
        return true;
      });
      await waitFor(`${label} focus`, () => isInsertionTargetFrontmost(targetProcessId));
      await waitFor(`${label} clipboard`, () => run("/usr/bin/pbpaste", [], { capture: true }) === sentinel);
    };

    runAccessibilityScript(`      set frontmost of targetProcess to true`);
    const secondCenter = getFocusedCenter(`desktop-e2e-content-${secondContentId}`);
    run(keySender, ["--key", "119"], { capture: true });
    const firstCenter = getFocusedCenter(`desktop-e2e-content-${firstContentId}`);
    clickAt(keySender, secondCenter);
    await sleep(250);
    clickAt(keySender, firstCenter);
    await sleep(250);
    clickAt(keySender, secondCenter, ["--command"]);
    await sleep(300);
    const commandClickExpected = `${firstContent} ${secondContent}`;
    await verify("ordered Command-click Enter", commandClickExpected, async () => {
      runAccessibilityScript(`      set frontmost of targetProcess to true`);
      run(keySender, ["", "--enter"], { capture: true });
    });

    if (!skipDirectInsert) {
      await verify(
        "global shortcut foreground capture",
        commandClickExpected,
        async () => {
          run(keySender, ["--key", "34", "--command", "--option"], { capture: true });
          await waitFor("shortcut activation", () => isProcessFrontmost());
          run(keySender, ["--key", "36"], { capture: true });
        },
        secondaryInsertionTarget.pid,
        [insertionTarget.pid],
        false,
      );
    }

    await verify("ordered selection middle-click", commandClickExpected, async () => {
      runAccessibilityScript(`      set frontmost of targetProcess to true`);
      await sleep(200);
      clickAt(keySender, firstCenter, ["--middle"]);
    });
    await verify("ordered selection content-menu insert", commandClickExpected, async () => {
      runAccessibilityScript(`      set frontmost of targetProcess to true`);
      clickAt(keySender, firstCenter, ["--right"]);
      await sleep(300);
      const menu = getFocusedCenter("desktop-e2e-content-menu-insert");
      clickAt(keySender, menu);
    });
    await verify(
      "target switch A to B",
      commandClickExpected,
      async () => {
        runAccessibilityScript(`      set frontmost of targetProcess to true`);
        run(keySender, ["", "--enter"], { capture: true });
      },
      secondaryInsertionTarget.pid,
      [insertionTarget.pid],
    );
    await verify(
      "target switch B to A",
      commandClickExpected,
      async () => {
        runAccessibilityScript(`      set frontmost of targetProcess to true`);
        run(keySender, ["", "--enter"], { capture: true });
      },
      insertionTarget.pid,
      [secondaryInsertionTarget.pid],
    );

    await verify("ordered Shift+Down Enter", `${secondContent} ${firstContent}`, async () => {
      runAccessibilityScript(`      set frontmost of targetProcess to true`);
      run(keySender, ["--key", "125", "--shift"], { capture: true });
      await sleep(200);
      run(keySender, ["", "--enter"], { capture: true });
    });
    await verify("Quick Insert single token", secondContent, async () => {
      runAccessibilityScript(`      set frontmost of targetProcess to true`);
      run(keySender, [secondRapidId], { capture: true });
      await sleep(300);
      run(keySender, ["", "--enter"], { capture: true });
    });
    const aliasExpression = `mixed-intro+${secondRapidId},OUTRO_2`;
    await verify(
      "Quick Insert mixed Rapid Alias expression",
      `${firstContent} ${secondContent} ${secondContent}`,
      async () => {
        runAccessibilityScript(`      set frontmost of targetProcess to true`);
        run(keySender, [aliasExpression], { capture: true });
        await sleep(300);
        run(keySender, ["", "--enter"], { capture: true });
      },
    );

    runAccessibilityScript(`
      my pressElement(targetProcess, "desktop-e2e-create-content")
      my pressElement(targetProcess, "desktop-e2e-create-content-tab-file")
      my setElementValue(targetProcess, "desktop-e2e-create-content-file-path", "${fileFixturePath}")
      my setElementValue(targetProcess, "desktop-e2e-create-content-rapid-alias", "E2E-File")
      my pressElement(targetProcess, "desktop-e2e-create-content-submit")`);
    await waitFor(
      "file content",
      () =>
        queryScalar(
          databasePath,
          `SELECT COUNT(*) FROM contents WHERE rapid_alias = 'E2E-File' AND file_path = ${sqlString(canonicalFileFixturePath)};`,
        ) === "1",
    );
    await verify("Quick Insert file content", `FILE:${canonicalFileFixturePath}`, async () => {
      runAccessibilityScript(`      set frontmost of targetProcess to true`);
      run(keySender, ["e2e-file"], { capture: true });
      await sleep(300);
      run(keySender, ["", "--enter"], { capture: true });
    });
    await verify(
      "Quick Insert mixed text and file content",
      `${firstContent}FILE:${canonicalFileFixturePath}${secondContent}`,
      async () => {
        runAccessibilityScript(`      set frontmost of targetProcess to true`);
        run(keySender, ["mixed-intro+e2e-file+OUTRO_2"], { capture: true });
        await sleep(300);
        run(keySender, ["", "--enter"], { capture: true });
      },
    );
    await verify(
      "Quick Insert file rejected by target",
      "",
      async () => {
        runAccessibilityScript(`      set frontmost of targetProcess to true`);
        run(keySender, ["e2e-file"], { capture: true });
        await sleep(200);
        run(keySender, ["", "--enter"], { capture: true });
        await waitFor("file rejection", () =>
          readInsertionTargetTitle(secondaryInsertionTarget.pid).endsWith("[file rejected]"),
        );
      },
      secondaryInsertionTarget.pid,
      [insertionTarget.pid],
    );
    rmSync(fileFixturePath);
    await verify("Quick Insert missing file skipped", "", async () => {
      runAccessibilityScript(`      set frontmost of targetProcess to true`);
      run(keySender, ["e2e-file"], { capture: true });
      await sleep(200);
      run(keySender, ["", "--enter"], { capture: true });
    });
    await waitFor("skip log", () => app.output().includes("All parts were skipped due to unavailable file payloads"));

    if (!skipDirectInsert) {
      const cases = [
        ["*-", secondRapidId, secondContent],
        ["--", "OUTRO_2", secondContent],
        ["=-", aliasExpression, `${firstContent} ${secondContent} ${secondContent}`],
      ];
      for (const [prefix, expression, expected] of cases) {
        await verify(`Direct Insert ${prefix} prefix`, expected, async () => {
          prepareInsertionTarget(insertionTarget.pid);
          run(keySender, [`${prefix}${expression}`, "--enter"], { capture: true });
        });
      }
    }

    const behavior = queryScalar(databasePath, "SELECT value FROM settings WHERE key = 'window_behavior';");
    if (behavior !== "always-on-top") throw new Error(`window behavior was not restored: ${behavior}`);
    console.log("macOS native desktop E2E passed");
    if (skipDirectInsert) console.log("Direct Insert and the global shortcut capture were skipped");
  } catch (error) {
    throw new Error([error.message, app?.output?.()].filter(Boolean).join("\n"));
  } finally {
    await stopApp(app);
    await stopApp(insertionTarget);
    await stopApp(secondaryInsertionTarget);
    if (originalInputSource) {
      try {
        run(inputSourceController, [originalInputSource], { capture: true });
      } catch {
        /* keep going */
      }
    }
    rmSync(insertionTargetDirectory, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
