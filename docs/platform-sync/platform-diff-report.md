# Platform Diff Report

> Generated at: 2026-05-27 10:21:50

## Summary

| Metric | macOS | Windows | Delta |
|--------|-------|---------|-------|
| Platform-specific code lines | 512 | 411 | 101 |
| Platform-specific files | 1 | 1 | 0 |
| Common/shared files | 9 | 9 | 0 |
| Total managed lines | 5331 | - | - |

## Dependencies

### Platform-Specific Dependencies

| Dependency | macOS | Windows |
|------------|-------|---------|
| objc | ✅ | ❌ |
| cocoa | ✅ | ❌ |
| rdev | ✅ | ❌ |
| libc | ✅ | ❌ |
| clipboard-win | ❌ | ✅ |
| windows | ❌ | ✅ |
| tauri-plugin-autostart | ✅ | ✅ |

### Common Dependencies (top 10)

- tauri
- tauri-plugin-dialog
- tauri-plugin-shell
- tauri-plugin-global-shortcut
- serde
- serde_json
- base64
- rusqlite
- chrono
- arboard

## Build Commands

| Command | Status |
|---------|--------|
| `tauri:dev` | ✅ node scripts/tauri-dev-safe.js |
| `tauri:build:win` | ✅ tauri build --bundles nsis --target x86_64-pc-windows-msvc |
| `tauri:build:mac` | ✅ tauri build --target universal-apple-darwin |

## Platform-Specific Files

### macOS (unix_impl.rs)

| File | Lines | Functions | Public APIs |
|------|-------|-----------|-------------|
| unix_impl.rs | 512 | 20 | - |

### Windows (windows_impl.rs)

| File | Lines | Functions | Public APIs |
|------|-------|-----------|-------------|
| windows_impl.rs | 411 | 12 | - |

## Common Files

| File | Lines |
|------|-------|
| mod.rs | 125 |
| insert.rs | 776 |
| parsing.rs | 170 |
| template.rs | 119 |
| types.rs | 61 |
| manager.rs | 774 |
| mod.rs | 454 |
| mod.rs | 1395 |
| types.rs | 534 |

## Sync Checklist

- [ ] macOS and Windows platform-specific code are functionally equivalent
- [ ] Platform conditionals (`#[cfg]`) are correctly applied
- [ ] Dependencies are available for both platforms
- [ ] Build commands work for both platforms
- [ ] Version numbers are synchronized
