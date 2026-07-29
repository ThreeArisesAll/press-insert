import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

function readJson(filePath) {
  return JSON.parse(readFileSync(filePath, "utf8"));
}

function assertVersion(version) {
  if (typeof version !== "string" || version.trim() === "") {
    throw new Error("package.json version must be a non-empty string");
  }
  return version.trim();
}

function updateJsonVersion(json, version, sourceName) {
  const parsed = JSON.parse(json);
  if (typeof parsed.version !== "string") {
    throw new Error(`Could not find string version in ${sourceName}`);
  }
  const versionPattern = /^(\s*"version"\s*:\s*)"[^"]*"/m;
  if (!versionPattern.test(json)) {
    throw new Error(`Could not find version field in ${sourceName}`);
  }
  return json.replace(versionPattern, `$1"${version}"`);
}

function detectEol(content) {
  if (content.includes("\r\n")) return "\r\n";
  if (content.includes("\n")) return "\n";
  if (content.includes("\r")) return "\r";
  return "\n";
}

function normalizeEolToLf(content) {
  return content.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
}

function updateCargoTomlVersion(cargoToml, version) {
  const eol = detectEol(cargoToml);
  const normalizedCargoToml = normalizeEolToLf(cargoToml);
  const packageBlockMatch = normalizedCargoToml.match(/\[package\]([\s\S]*?)(\n\[|$)/);
  if (!packageBlockMatch) {
    throw new Error("Could not find [package] section in src-tauri/Cargo.toml");
  }

  const packageBlock = packageBlockMatch[1];
  const versionLinePattern = /^[ \t]*version[ \t]*=[ \t]*"[^"]+"[ \t]*$/m;
  if (!versionLinePattern.test(packageBlock)) {
    throw new Error("Could not find package version in src-tauri/Cargo.toml");
  }
  const updatedPackageBlock = packageBlock.replace(versionLinePattern, `version = "${version}"`);

  const updatedNormalizedCargoToml = normalizedCargoToml.replace(packageBlock, updatedPackageBlock);
  return updatedNormalizedCargoToml.replace(/\n/g, eol);
}

function main() {
  const root = process.cwd();
  const packageJsonPath = resolve(root, "package.json");
  const tauriConfigPath = resolve(root, "src-tauri", "tauri.conf.json");
  const cargoTomlPath = resolve(root, "src-tauri", "Cargo.toml");

  const packageJson = readJson(packageJsonPath);
  const version = assertVersion(packageJson.version);

  const tauriConfig = readFileSync(tauriConfigPath, "utf8");
  const updatedTauriConfig = updateJsonVersion(tauriConfig, version, "src-tauri/tauri.conf.json");
  writeFileSync(tauriConfigPath, updatedTauriConfig, "utf8");

  const cargoToml = readFileSync(cargoTomlPath, "utf8");
  const updatedCargoToml = updateCargoTomlVersion(cargoToml, version);
  writeFileSync(cargoTomlPath, updatedCargoToml, "utf8");

  console.log(`[version:sync] Synced version ${version}`);
}

main();
