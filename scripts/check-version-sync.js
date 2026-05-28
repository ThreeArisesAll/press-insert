import { readFileSync } from "node:fs";
import { resolve } from "node:path";

function readJson(filePath) {
  return JSON.parse(readFileSync(filePath, "utf8"));
}

function getCargoPackageVersion(cargoToml) {
  const packageBlockMatch = cargoToml.match(/\[package\]([\s\S]*?)(\n\[|$)/);
  if (!packageBlockMatch) {
    throw new Error("Could not find [package] section in src-tauri/Cargo.toml");
  }

  const versionMatch = packageBlockMatch[1].match(/^\s*version\s*=\s*"([^"]+)"\s*$/m);
  if (!versionMatch) {
    throw new Error("Could not find package version in src-tauri/Cargo.toml");
  }

  return versionMatch[1];
}

function assertStringVersion(value, sourceName) {
  if (typeof value !== "string" || value.trim() === "") {
    throw new Error(`Version in ${sourceName} must be a non-empty string`);
  }
  return value.trim();
}

function main() {
  const root = process.cwd();
  const packageJsonPath = resolve(root, "package.json");
  const tauriConfigPath = resolve(root, "src-tauri", "tauri.conf.json");
  const cargoTomlPath = resolve(root, "src-tauri", "Cargo.toml");

  const packageJsonVersion = assertStringVersion(readJson(packageJsonPath).version, "package.json");
  const tauriConfigVersion = assertStringVersion(readJson(tauriConfigPath).version, "src-tauri/tauri.conf.json");
  const cargoTomlVersion = getCargoPackageVersion(readFileSync(cargoTomlPath, "utf8"));

  const versionMap = {
    "package.json": packageJsonVersion,
    "src-tauri/tauri.conf.json": tauriConfigVersion,
    "src-tauri/Cargo.toml": cargoTomlVersion,
  };

  const uniqueVersions = [...new Set(Object.values(versionMap))];
  if (uniqueVersions.length !== 1) {
    console.error("[check:version-sync] Version mismatch detected:");
    for (const [name, version] of Object.entries(versionMap)) {
      console.error(`  - ${name}: ${version}`);
    }
    process.exit(1);
  }

  console.log(`[check:version-sync] OK (${uniqueVersions[0]})`);
}

main();
