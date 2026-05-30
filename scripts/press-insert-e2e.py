import argparse
import json
import os
import sqlite3
import subprocess
import sys
import time
from pathlib import Path


TEXT_ID = 20
IMAGE_ID = 60
VIDEO_ID = 84
AUDIO_ID = 82
TEXT_ID_STR = str(TEXT_ID)
MIXED_EXPR = "20+60+84+82"
DEFAULT_MODE = "all"
DEFAULT_TARGET = "desktop-test-txt"
SUPPORTED_MODES = {"all", "direct", "quick", "combo"}


class E2EFailure(RuntimeError):
    pass


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(add_help=False)
    parser.add_argument("--mode", default=DEFAULT_MODE)
    parser.add_argument("--target", default=DEFAULT_TARGET)
    parser.add_argument("--plan-json", default="")
    args = parser.parse_args()

    if args.mode not in SUPPORTED_MODES:
        raise E2EFailure(f"Invalid mode: {args.mode}")
    if args.target != DEFAULT_TARGET:
        raise E2EFailure(f"Invalid target: {args.target}")

    return args


def parse_execution_plan(plan_json: str):
    if not plan_json:
        raise E2EFailure("Execution plan is missing.")

    try:
        plan = json.loads(plan_json)
    except json.JSONDecodeError as exc:
        raise E2EFailure(f"Execution plan JSON is invalid: {exc}") from exc

    if not isinstance(plan, list) or not plan:
        raise E2EFailure("Execution plan must be a non-empty list.")

    normalized_plan = []
    for item in plan:
        if not isinstance(item, dict):
            raise E2EFailure("Execution plan items must be objects.")

        mode = item.get("mode")
        case_id = item.get("id")
        expression = item.get("expression")

        if mode not in SUPPORTED_MODES - {"all"}:
            raise E2EFailure(f"Execution plan contains unsupported mode: {mode}")
        if not isinstance(case_id, str) or not case_id:
            raise E2EFailure("Execution plan item is missing a valid id.")
        if not isinstance(expression, str) or not expression:
            raise E2EFailure("Execution plan item is missing a valid expression.")

        normalized_plan.append({
            "mode": mode,
            "id": case_id,
            "expression": expression,
        })

    return normalized_plan


def load_dependencies():
    if sys.platform != "win32":
        raise E2EFailure("This end-to-end helper currently supports Windows only.")

    try:
        import win32api
        import win32clipboard
        import win32con
        from pywinauto import Desktop
        from pywinauto.keyboard import send_keys
    except ImportError as exc:
        raise E2EFailure(
            "Missing Python desktop automation dependency. Install `pywinauto` in the Python environment used by this command."
        ) from exc

    return {
        "win32api": win32api,
        "win32clipboard": win32clipboard,
        "win32con": win32con,
        "Desktop": Desktop,
        "send_keys": send_keys,
    }


def repo_db_path() -> Path:
    appdata = Path(os.environ["APPDATA"])
    return appdata / "com.press-insert.desktop" / "press_insert.db"


def load_expected_text() -> str:
    db_path = repo_db_path()
    if not db_path.exists():
        raise E2EFailure(f"Press Insert database not found: {db_path}")

    db_uri = f"file:{db_path.as_posix()}?mode=ro"
    connection = sqlite3.connect(db_uri, uri=True)
    try:
        row = connection.execute(
            "SELECT text_value FROM contents WHERE display_id = ?", (TEXT_ID,)
        ).fetchone()
    finally:
        connection.close()

    if not row or not row[0]:
        raise E2EFailure(f"Display ID {TEXT_ID} text content was not found in the current database.")

    return row[0]


def with_clipboard(deps, action, retries=12, sleep_s=0.08):
    clipboard = deps["win32clipboard"]
    last_error = None
    for _ in range(retries):
        try:
            clipboard.OpenClipboard()
            try:
                return action()
            finally:
                clipboard.CloseClipboard()
        except Exception as exc:  # noqa: BLE001
            last_error = exc
            time.sleep(sleep_s)

    raise E2EFailure(f"Clipboard remained busy: {last_error}")


def set_clipboard_text(deps, text: str) -> None:
    clipboard = deps["win32clipboard"]

    def _set():
        clipboard.EmptyClipboard()
        clipboard.SetClipboardText(text, clipboard.CF_UNICODETEXT)

    with_clipboard(deps, _set)


def get_clipboard_text(deps) -> str:
    clipboard = deps["win32clipboard"]
    return with_clipboard(deps, lambda: clipboard.GetClipboardData(clipboard.CF_UNICODETEXT))


def attach_windows(deps):
    Desktop = deps["Desktop"]
    desktop_test_path = Path.home() / "Desktop" / "test.txt"
    if not desktop_test_path.exists():
        raise E2EFailure(f"Desktop target file not found: {desktop_test_path}")

    notepad = Desktop(backend="uia").window(title_re=r".*test\.txt - Notepad")
    if not notepad.exists(timeout=2):
        raise E2EFailure("`test.txt - Notepad` window not found. Open Desktop/test.txt in Notepad first.")

    tasklist = subprocess.run(
        ["tasklist", "/FI", "IMAGENAME eq press-insert.exe", "/FO", "CSV", "/NH"],
        capture_output=True,
        text=True,
        check=False,
    )
    if "press-insert.exe" not in tasklist.stdout.lower():
        raise E2EFailure(
            "`press-insert.exe` process not found. Start `npm run tauri:dev` manually before running this command."
        )

    return notepad, desktop_test_path


def tap(deps, vk: int, hold_ms: int = 25) -> None:
    deps["win32api"].keybd_event(vk, 0, 0, 0)
    time.sleep(hold_ms / 1000.0)
    deps["win32api"].keybd_event(vk, 0, deps["win32con"].KEYEVENTF_KEYUP, 0)
    time.sleep(0.025)


def tap_shifted(deps, vk: int) -> None:
    deps["win32api"].keybd_event(deps["win32con"].VK_SHIFT, 0, 0, 0)
    time.sleep(0.02)
    tap(deps, vk, 20)
    deps["win32api"].keybd_event(
        deps["win32con"].VK_SHIFT, 0, deps["win32con"].KEYEVENTF_KEYUP, 0
    )
    time.sleep(0.02)


def set_notepad_text(deps, notepad, text: str) -> None:
    send_keys = deps["send_keys"]
    notepad.set_focus()
    time.sleep(0.15)
    send_keys("^a{BACKSPACE}", pause=0.01, vk_packet=False)
    set_clipboard_text(deps, text)
    send_keys("^v", pause=0.01, vk_packet=False)
    send_keys("{END}", pause=0.01, vk_packet=False)
    time.sleep(0.12)


def read_notepad_text(deps, notepad, text_file_path: Path) -> str:
    send_keys = deps["send_keys"]
    notepad.set_focus()
    time.sleep(0.12)
    send_keys("^s", pause=0.01, vk_packet=False)
    time.sleep(0.2)
    return text_file_path.read_text(encoding="utf-8")


def open_press_insert_from_notepad(deps, notepad):
    Desktop = deps["Desktop"]
    send_keys = deps["send_keys"]
    notepad.set_focus()
    time.sleep(0.12)
    send_keys("{VK_INSERT}", pause=0.02)
    time.sleep(0.65)

    press_insert = Desktop(backend="uia").window(title="Press Insert")
    if not press_insert.exists(timeout=2):
        raise E2EFailure(
            "`Press Insert` window did not appear after pressing Insert. Ensure the manual `npm run tauri:dev` session is running and responsive."
        )

    press_insert.set_focus()
    time.sleep(0.12)


def type_direct_token_and_enter(deps, notepad, display_id: int) -> None:
    notepad.set_focus()
    time.sleep(0.1)
    tap_shifted(deps, 0x38)  # '*'
    tap(deps, 0xBD)  # '-'
    for ch in str(display_id):
        tap(deps, ord(ch))
    tap(deps, deps["win32con"].VK_RETURN)


def quick_case(deps, notepad, text_file_path: Path, expression: str) -> str:
    send_keys = deps["send_keys"]
    prefix = f"Q{expression}:"
    set_notepad_text(deps, notepad, prefix)
    open_press_insert_from_notepad(deps, notepad)
    send_keys(expression.replace("+", "{+}") + "{ENTER}", pause=0.02, vk_packet=False)
    time.sleep(1.15)
    return read_notepad_text(deps, notepad, text_file_path)


def combo_case(deps, notepad, text_file_path: Path, expression: str) -> str:
    send_keys = deps["send_keys"]
    prefix = f"C{expression}:"
    set_notepad_text(deps, notepad, prefix)
    open_press_insert_from_notepad(deps, notepad)
    combo_input = "-" + expression.replace("+", "{+}") + "{ENTER}"
    send_keys(combo_input, pause=0.02, vk_packet=False)
    time.sleep(1.25)
    return read_notepad_text(deps, notepad, text_file_path)


def direct_case(deps, notepad, text_file_path: Path, expression: str) -> str:
    set_notepad_text(deps, notepad, "")
    notepad.set_focus()
    time.sleep(0.1)
    tap_shifted(deps, 0x38)  # '*'
    tap(deps, 0xBD)  # '-'
    for ch in expression:
        if ch == "+":
            tap_shifted(deps, 0xBB)
        else:
            tap(deps, ord(ch))
    tap(deps, deps["win32con"].VK_RETURN)
    time.sleep(2.2 if "+" in expression else 1.15)
    return read_notepad_text(deps, notepad, text_file_path)


def evaluate_single_case(mode: str, display_id, output: str, expected_head: str):
    normalized_id = str(display_id)

    if mode == "direct":
        if normalized_id == TEXT_ID_STR:
            passed = expected_head in output
            return passed, "Direct text item should replace the trigger token with text content."
        if normalized_id == MIXED_EXPR:
            passed = expected_head in output
            return passed, "Direct mixed expression should insert only the text item into Notepad."
        passed = output == ""
        return passed, "Direct media item should not leave visible text in Notepad."

    if mode == "quick":
        prefix = f"Q{normalized_id}:"
        if normalized_id == TEXT_ID_STR:
            passed = output.startswith(prefix) and expected_head in output
            return passed, "Quick text item should append text after the marker prefix."
        passed = output == prefix
        return passed, "Quick media item should leave the Notepad marker unchanged."

    prefix = f"C{normalized_id}:"
    if normalized_id == TEXT_ID_STR:
        passed = output.startswith(prefix) and expected_head in output
        return passed, "Combo text item should append text after the marker prefix."
    passed = output == prefix
    return passed, "Combo media item should leave the Notepad marker unchanged."


def evaluate_combo_mixed_case(output: str, expected_head: str):
    prefix = f"C{MIXED_EXPR}:"
    passed = output.startswith(prefix) and expected_head in output
    note = "Mixed combo should retain the marker and insert only the text item into Notepad."
    return passed, note


def build_case_record(mode: str, case_id, output: str, expected_head: str):
    if mode == "combo" and case_id == MIXED_EXPR:
        passed, note = evaluate_combo_mixed_case(output, expected_head)
    else:
        passed, note = evaluate_single_case(mode, case_id, output, expected_head)

    return {
        "mode": mode,
        "id": case_id,
        "passed": passed,
        "expectation": note,
        "output_escaped": output.encode("unicode_escape").decode(),
        "length": len(output),
    }


def run_cases(execution_plan, deps, notepad, text_file_path: Path, expected_text: str):
    expected_head = expected_text[:24]
    cases = []

    for plan_item in execution_plan:
        mode = plan_item["mode"]
        case_id = plan_item["id"]
        expression = plan_item["expression"]

        if mode == "direct":
            output = direct_case(deps, notepad, text_file_path, expression)
        elif mode == "quick":
            output = quick_case(deps, notepad, text_file_path, expression)
        else:
            output = combo_case(deps, notepad, text_file_path, expression)

        cases.append(build_case_record(mode, case_id, output, expected_head))

    return {
        "mode": "custom-plan",
        "target": DEFAULT_TARGET,
        "expected_text_head_escaped": expected_head.encode("unicode_escape").decode(),
        "cases": cases,
    }


def validate_summary(summary) -> None:
    failures = [case for case in summary["cases"] if not case["passed"]]
    if not failures:
        return

    direct_failures = [case for case in failures if case["mode"] == "direct"]
    if direct_failures:
        raise E2EFailure(
            "One or more Direct Insert cases failed. For automated Direct Insert in dev, restart `npm run tauri:dev` with `PI_ALLOW_INJECTED_DIRECT_INSERT=1`."
        )

    first_failure = failures[0]
    raise E2EFailure(
        f"E2E case failed: mode={first_failure['mode']} id={first_failure['id']} expectation={first_failure['expectation']}"
    )


def main() -> int:
    args = parse_args()
    execution_plan = parse_execution_plan(args.plan_json)
    deps = load_dependencies()
    expected_text = load_expected_text()
    notepad, text_file_path = attach_windows(deps)
    summary = run_cases(execution_plan, deps, notepad, text_file_path, expected_text)
    summary["mode"] = args.mode
    summary["target"] = args.target
    print(json.dumps(summary, ensure_ascii=True, indent=2))
    validate_summary(summary)
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except E2EFailure as error:
        print(str(error), file=sys.stderr)
        raise SystemExit(1)
