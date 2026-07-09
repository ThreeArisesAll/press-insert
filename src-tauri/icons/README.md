# Application Icons

This directory contains the application icons for PressInsert.

## Current Status

Icons have been generated using Tauri's icon generation tool. For production use, you should replace these with custom-designed icons that reflect your brand.

## Icon Files

Bundler-referenced (see `tauri.conf.json` → `bundle.icon`):

- `32x32.png` - Small icon (also tray fallback in `tray.rs`)
- `64x64.png` - Medium icon
- `128x128.png` - Standard icon
- `128x128@2x.png` - High-DPI variant (256x256)
- `icon.icns` - macOS application icon (contains all standard sizes)
- `icon.ico` - Windows executable icon

Source master (not bundled, kept for regeneration):

- `icon-source.png` - 1024x1024 master; all icons above are derived from this

## macOS Icon Specifications

The icon follows Apple Human Interface Guidelines:

- Content area occupies ~75% of canvas with ~12.5% padding on each side
- Source master is 1024x1024 PNG
- .icns file contains: 16x16, 32x32, 64x64, 128x128, 256x256, 512x512, 1024x1024
- System automatically applies corner radius mask (do not add rounded corners manually)

## How to Create Custom Icons

1. Design a 1024x1024 PNG image with your logo
2. Use Tauri's icon generator:

```bash
npx tauri icon path/to/your-icon.png
```

This will generate all required icons automatically.

## Icon Requirements

- Use a transparent background where appropriate
- Ensure good visibility at small sizes
- Consider both light and dark backgrounds
- Test on all target platforms

## Resources

- [Apple Human Interface Guidelines - App Icons](https://developer.apple.com/design/human-interface-guidelines/app-icons)
- [Windows Icon Design Guidelines](https://docs.microsoft.com/en-us/windows/apps/design/style/iconography)
- [ freedesktop.org Icon Theme Specification](https://specifications.freedesktop.org/icon-theme-spec/icon-theme-spec-latest.html)
