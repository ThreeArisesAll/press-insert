import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import path from "node:path";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const DEFAULT_OPTIONS = { help: false, mode: "all", target: "desktop-test-txt", pythonCommand: "python" };

const VALID_MODES = new Set(["all", "direct", "quick", "combo"]);
const VALID_TARGETS = new Set(["desktop-test-txt"]);

export function buildExecutionPlan(mode) {
  const plan = [];
  const singleIds = ["20", "60", "84", "82"];
  const selectedModes = mode === "all" ? ["direct", "quick", "combo"] : [mode];

  for (const selectedMode of selectedModes) {
    for (const id of singleIds) {
      plan.push({ mode: selectedMode, id, expression: id });
    }
  }

  if (selectedModes.includes("direct")) {
    plan.push({ mode: "direct", id: "20+60+84+82", expression: "20+60+84+82" });
  }

  if (selectedModes.includes("combo")) {
    plan.push({ mode: "combo", id: "20+60+84+82", expression: "20+60+84+82" });
  }

  return plan;
}

export function parseArgs(argv) {
  const options = { ...DEFAULT_OPTIONS };

  for (const arg of argv) {
    if (arg === "--help" || arg === "-h") {
      return { ...options, help: true };
    }

    if (arg.startsWith("--mode=")) {
      const value = arg.slice("--mode=".length);
      if (!VALID_MODES.has(value)) {
        throw new Error(`Invalid mode: ${value}`);
      }
      options.mode = value;
      continue;
    }

    if (arg.startsWith("--target=")) {
      const value = arg.slice("--target=".length);
      if (!VALID_TARGETS.has(value)) {
        throw new Error(`Invalid target: ${value}`);
      }
      options.target = value;
      continue;
    }

    if (arg.startsWith("--python=")) {
      const value = arg.slice("--python=".length).trim();
      if (!value) {
        throw new Error("Python command cannot be empty");
      }
      options.pythonCommand = value;
      continue;
    }

    throw new Error(`Unknown option: ${arg}`);
  }

  return options;
}

function formatHelp() {
  return [
    "Usage: npm run e2e:insert:notepad -- [--mode=all|direct|quick|combo] [--python=<command>]",
    "",
    "Runs the Press Insert end-to-end Notepad smoke flow against Desktop/test.txt.",
    "This command requires a manually started `npm run tauri:dev` session and an open `test.txt - Notepad` window.",
    "For automated Direct Insert cases in dev, start the dev session with `PI_ALLOW_INJECTED_DIRECT_INSERT=1`.",
  ].join("\n");
}

function buildPythonArgs(options) {
  const executionPlanJson = JSON.stringify(buildExecutionPlan(options.mode));
  return [
    path.join(__dirname, "press-insert-e2e.py"),
    `--mode=${options.mode}`,
    `--target=${options.target}`,
    `--plan-json=${executionPlanJson}`,
  ];
}

function normalizeFailureMessage(result) {
  const stderr = String(result.stderr ?? "").trim();
  const stdout = String(result.stdout ?? "").trim();

  if (stderr) {
    return stderr;
  }

  if (stdout) {
    return stdout;
  }

  if (result.error) {
    return `Failed to start python helper: ${result.error.message}`;
  }

  return "Python helper failed without output.";
}

export function runCli(argv = process.argv.slice(2), deps = {}) {
  const options = parseArgs(argv);

  if (options.help) {
    console.log(formatHelp());
    return 0;
  }

  const spawnRunner =
    deps.spawnRunner ??
    ((command, args) => spawnSync(command, args, { cwd: path.resolve(__dirname, ".."), encoding: "utf8" }));

  const result = spawnRunner(options.pythonCommand, buildPythonArgs(options), options);

  if (result.stdout) {
    process.stdout.write(result.stdout);
  }

  if (result.status === 0) {
    return 0;
  }

  console.error(`[press-insert-e2e] ${normalizeFailureMessage(result)}`);
  return 1;
}

const entryFilePath = process.argv[1] ? path.resolve(process.argv[1]) : null;
if (entryFilePath && entryFilePath === __filename) {
  try {
    process.exitCode = runCli();
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`[press-insert-e2e] ${message}`);
    process.exitCode = 1;
  }
}
