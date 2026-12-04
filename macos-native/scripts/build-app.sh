#!/bin/bash
set -euo pipefail
root="$(cd "$(dirname "$0")/../.." && pwd)"
package="$root/macos-native"
configuration="${1:-debug}"
e2e="${2:-}"
swift build --package-path "$package" -c "$configuration" --product PressInsert
bin="$package/.build/$configuration/PressInsert"
if [[ "$e2e" == "--e2e" ]]; then
  name="PressInsertMacNativeE2E"
  identifier="com.press-insert.macos-native.e2e"
else
  name="PressInsert"
  identifier="com.press-insert.macos-native"
fi
app="$package/dist/$name.app"
rm -rf "$app"
mkdir -p "$app/Contents/MacOS" "$app/Contents/Resources/sounds"
cp "$bin" "$app/Contents/MacOS/$name"
cp "$root/public/sounds/"*.mp3 "$app/Contents/Resources/sounds/"
cp "$root/src-tauri/icons/icon.icns" "$app/Contents/Resources/AppIcon.icns"
cat > "$app/Contents/Info.plist" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleDevelopmentRegion</key>
  <string>en</string>
  <key>CFBundleExecutable</key>
  <string>$name</string>
  <key>CFBundleIconFile</key>
  <string>AppIcon</string>
  <key>CFBundleIdentifier</key>
  <string>$identifier</string>
  <key>CFBundleName</key>
  <string>$name</string>
  <key>CFBundleDisplayName</key>
  <string>PressInsert</string>
  <key>CFBundlePackageType</key>
  <string>APPL</string>
  <key>CFBundleShortVersionString</key>
  <string>0.2.29</string>
  <key>CFBundleVersion</key>
  <string>0.2.29</string>
  <key>LSMinimumSystemVersion</key>
  <string>13.0</string>
  <key>NSHighResolutionCapable</key>
  <true/>
  <key>NSAccessibilityUsageDescription</key>
  <string>PressInsert uses Accessibility to insert content into the app you are using and to listen for the global shortcut.</string>
</dict>
</plist>
EOF
codesign --force --sign - "$app" >/dev/null
echo "$app"
