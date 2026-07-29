import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import test from "node:test";

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const syncScript = join(projectRoot, "scripts", "sync-version.js");
const checkScript = join(projectRoot, "scripts", "check-version-sync.js");

function createFixture() {
  const root = mkdtempSync(join(tmpdir(), "press-insert-version-test-"));
  const tauriDir = join(root, "src-tauri");
  const packageJson = {
    version: "1.2.3",
    scripts: {
      "pretauri:build": "npm run version:sync",
      "pretauri:build:mac": "npm run version:sync",
      "pretauri:build:win": "npm run version:sync",
    },
  };
  const tauriConfig = `{
  "productName": "PressInsert",
  "version": "0.0.0",
  "bundle": { "macOS": { "minimumSystemVersion": "12.0" } }
}
`;
  const cargoToml = `[package]
name = "press-insert"
version = "0.0.0"

[dependencies]
`;

  writeFileSync(join(root, "package.json"), `${JSON.stringify(packageJson, null, 2)}\n`);
  return { root, packageJson, tauriConfig, cargoToml, tauriDir };
}

test("sync-version updates only version fields and preserves surrounding formatting", () => {
  const fixture = createFixture();
  try {
    mkdirSync(fixture.tauriDir);
    writeFileSync(join(fixture.tauriDir, "tauri.conf.json"), fixture.tauriConfig);
    writeFileSync(join(fixture.tauriDir, "Cargo.toml"), fixture.cargoToml);

    const result = spawnSync(process.execPath, [syncScript], { cwd: fixture.root, encoding: "utf8" });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(
      readFileSync(join(fixture.tauriDir, "tauri.conf.json"), "utf8"),
      fixture.tauriConfig.replace('"version": "0.0.0"', '"version": "1.2.3"'),
    );
    assert.equal(
      readFileSync(join(fixture.tauriDir, "Cargo.toml"), "utf8"),
      fixture.cargoToml.replace('version = "0.0.0"', 'version = "1.2.3"'),
    );
  } finally {
    rmSync(fixture.root, { recursive: true, force: true });
  }
});

test("check-version-sync rejects implicit bumps in build hooks", () => {
  const fixture = createFixture();
  try {
    mkdirSync(fixture.tauriDir);
    writeFileSync(join(fixture.tauriDir, "tauri.conf.json"), fixture.tauriConfig.replace("0.0.0", "1.2.3"));
    writeFileSync(join(fixture.tauriDir, "Cargo.toml"), fixture.cargoToml.replace("0.0.0", "1.2.3"));
    fixture.packageJson.scripts["pretauri:build"] = "npm run version:bump:patch";
    writeFileSync(join(fixture.root, "package.json"), `${JSON.stringify(fixture.packageJson, null, 2)}\n`);

    const result = spawnSync(process.execPath, [checkScript], { cwd: fixture.root, encoding: "utf8" });
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /must not bump versions/);
  } finally {
    rmSync(fixture.root, { recursive: true, force: true });
  }
});
