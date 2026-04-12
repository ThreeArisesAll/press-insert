# Application Icons

This directory contains the application icons for Press Insert.

## Current Status

Icons have been generated using Tauri's icon generation tool. For production use, you should replace these with custom-designed icons that reflect your brand.

## Required Icon Files

- `32x32.png` - Small icon for Windows
- `128x128.png` - Standard icon for macOS/Windows
- `128x128@2x.png` - High-DPI variant
- `icon.icns` - macOS application icon
- `icon.ico` - Windows executable icon
- `icon.png` - Source icon (512x512 recommended)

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
