import assert from "node:assert/strict";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import test from "node:test";

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const compareScript = join(projectRoot, "scripts", "platform-compare.js");

const pairPaths = [
  "pi_trigger/macos_impl.rs",
  "pi_trigger/windows_impl.rs",
  "screenshot/macos_impl.rs",
  "screenshot/windows_impl.rs",
  "clipboard/manager/macos.rs",
  "clipboard/manager/windows.rs",
  "shortcut/foreground/macos.rs",
  "shortcut/foreground/windows.rs",
];

function declarations(names) {
  return names.map((name) => `pub(crate) fn ${name}() {}\n`).join("");
}

const fixtureDefaults = {
  "pi_trigger/macos_impl.rs": declarations(["force_resume_input_capture"]),
  "pi_trigger/windows_impl.rs": declarations(["is_same_foreground_window"]),
  "screenshot/macos_impl.rs": "",
  "screenshot/windows_impl.rs": "",
  "clipboard/manager/macos.rs": declarations([
    "start_platform_monitoring",
    "get_macos_pasteboard_change_count",
    "read_macos_pasteboard_file_content",
    "read_macos_image_fallback_content",
    "check_macos_for_gif",
  ]),
  "clipboard/manager/windows.rs": declarations([
    "start_platform_monitoring",
    "windows_clipboard_sequence_number",
    "check_for_gif",
    "read_windows_image_fallback_content",
    "wrap_dib_with_bitmap_file_header",
    "read_windows_hdrop_file_content",
  ]),
  "shortcut/foreground/macos.rs": declarations([
    "macos_front_window_title_for_pid",
    "capture_frontmost_window_id",
    "get_focus_anchor_rect_from_handle",
    "get_monitor_work_area_from_handle",
    "restore_focus_to_target_application",
    "get_foreground_window_info_internal",
    "has_target_application_focus",
    "start_target_application_tracker",
    "stop_target_application_tracker",
    "is_foreground_terminal_app",
  ]),
  "shortcut/foreground/windows.rs": declarations([
    "get_window_info_for_hwnd",
    "get_focus_anchor_rect_from_handle",
    "get_monitor_work_area_from_handle",
    "restore_focus_to_target_application",
    "get_foreground_window_info_internal",
    "has_target_application_focus",
    "start_target_application_tracker",
    "stop_target_application_tracker",
    "is_foreground_terminal_app",
  ]),
};

function runComparison(root, mode) {
  const args = [join(root, "scripts", "platform-compare.js")];
  if (mode) args.push(mode);
  return spawnSync(process.execPath, args, { cwd: root, encoding: "utf8" });
}

function createFixture(overrides = {}) {
  const root = mkdtempSync(join(tmpdir(), "press-insert-platform-compare-"));
  mkdirSync(join(root, "scripts"), { recursive: true });
  writeFileSync(join(root, "package.json"), '{"type":"module"}\n');
  copyFileSync(compareScript, join(root, "scripts", "platform-compare.js"));

  for (const path of pairPaths) {
    const fullPath = join(root, "src-tauri", "src", path);
    mkdirSync(dirname(fullPath), { recursive: true });
    writeFileSync(fullPath, overrides[path] ?? fixtureDefaults[path]);
  }
  return root;
}

test("accepts the repository's registered OS-specific platform APIs", () => {
  const result = runComparison(projectRoot);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Platform API contracts: 4\/4 valid/);
  assert.doesNotMatch(result.stdout, /DRIFT/);
});

test("ignores public methods nested inside impl blocks", () => {
  const root = createFixture({ "screenshot/macos_impl.rs": "impl Guard {\n    pub fn new() -> Self { Self }\n}\n" });
  try {
    const result = runComparison(root);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /Platform API contracts: 4\/4 valid/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("detects an unexpected top-level public async function", () => {
  const root = createFixture({ "screenshot/macos_impl.rs": "pub async fn capture() {}\n" });
  try {
    const result = runComparison(root);
    assert.notEqual(result.status, 0);
    assert.match(result.stdout, /Only in macOS: capture/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("returns a failing status for an unexpected platform API difference", () => {
  const root = createFixture({ "screenshot/windows_impl.rs": "pub fn unexpected_windows_api() {}\n" });
  try {
    const result = runComparison(root);
    assert.notEqual(result.status, 0);
    assert.match(result.stdout, /Only in Windows: unexpected_windows_api/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("fails when a required shared API disappears from one platform", () => {
  const root = createFixture({
    "clipboard/manager/windows.rs": declarations([
      "windows_clipboard_sequence_number",
      "check_for_gif",
      "read_windows_image_fallback_content",
      "wrap_dib_with_bitmap_file_header",
      "read_windows_hdrop_file_content",
    ]),
  });
  try {
    const result = runComparison(root);
    assert.notEqual(result.status, 0);
    assert.match(result.stdout, /Missing from Windows contract: start_platform_monitoring/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("fails when a registered platform-only API disappears", () => {
  const root = createFixture({ "pi_trigger/macos_impl.rs": "" });
  try {
    const result = runComparison(root);
    assert.notEqual(result.status, 0);
    assert.match(result.stdout, /Missing from macOS contract: force_resume_input_capture/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("fails when a configured platform file is missing", () => {
  const root = createFixture();
  try {
    rmSync(join(root, "src-tauri", "src", "screenshot", "windows_impl.rs"));
    const result = runComparison(root);
    assert.notEqual(result.status, 0);
    assert.match(result.stdout, /Missing Windows file/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("progress mode writes the validated API contract result", () => {
  const root = createFixture();
  try {
    const result = runComparison(root, "progress");
    assert.equal(result.status, 0, result.stderr);
    const report = readFileSync(join(root, "docs", "platform-sync", "progress-report.md"), "utf8");
    assert.match(report, /Platform API contracts: \*\*4\/4\*\* valid/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
