# Platform Sync Progress Report

Generated: 2026-06-16

## Summary

- Platform file pairs: **3/4** in sync
- Total `cfg` blocks: **173**
  - macOS: 106, Windows: 27, Other: 40

## Pairs with drift

### `clipboard/manager/macos.rs` ↔ `clipboard/manager/windows.rs`

- macOS-only fns: `get_macos_pasteboard_change_count`, `read_macos_pasteboard_file_content`, `read_macos_image_fallback_content`, `check_macos_for_gif`
- Windows-only fns: `check_for_gif`, `read_windows_image_fallback_content`, `wrap_dib_with_bitmap_file_header`, `read_windows_hdrop_file_content`

## MacOS-only files

- `shortcut/foreground/macos.rs`
- `trackpad_gesture.rs`

## Windows-only files

- `shortcut/foreground/windows.rs`
- `windows_ime_profile.rs`
- `windows_ime_ipc.rs`
- `windows_ime_protocol.rs`
- `windows_ime_session.rs`
