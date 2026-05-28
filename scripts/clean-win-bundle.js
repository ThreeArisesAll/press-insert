import { existsSync, rmSync } from "node:fs";
import { resolve } from "node:path";

const bundleDir = resolve(process.cwd(), "src-tauri", "target", "x86_64-pc-windows-msvc", "release", "bundle");

if (existsSync(bundleDir)) {
  rmSync(bundleDir, { recursive: true, force: true });
  console.log(`[clean-win-bundle] Removed ${bundleDir}`);
} else {
  console.log(`[clean-win-bundle] Nothing to clean at ${bundleDir}`);
}
