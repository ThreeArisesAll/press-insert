#!/usr/bin/env node
/**
 * CI check: verify that frontend and backend setting key sets are consistent.
 *
 * Reads key constants from:
 *   - src/constants/settingsKeys.ts  (frontend)
 *   - src-tauri/src/settings_keys.rs (backend)
 *
 * Exits with code 1 if the key sets differ.
 */
import { readFileSync } from "fs";
import { join, dirname } from "path";
import { fileURLToPath } from "url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, "..");

const TS_PATH = join(ROOT, "src", "constants", "settingsKeys.ts");
const RS_PATH = join(ROOT, "src-tauri", "src", "settings_keys.rs");

function parseTsKeys(content) {
  const keys = [];
  for (const line of content.split("\n")) {
    const match = line.match(
      /export\s+const\s+SETTING_KEY_\w+\s*=\s*"([^"]+)"/
    );
    if (match) {
      keys.push(match[1]);
    }
  }
  return keys.sort();
}

function parseRsKeys(content) {
  const keys = [];
  for (const line of content.split("\n")) {
    const match = line.match(/pub\s+const\s+\w+:\s*&str\s*=\s*"([^"]+)"/);
    if (match) {
      keys.push(match[1]);
    }
  }
  return keys.sort();
}

const tsKeys = parseTsKeys(readFileSync(TS_PATH, "utf-8"));
const rsKeys = parseRsKeys(readFileSync(RS_PATH, "utf-8"));

const tsSet = new Set(tsKeys);
const rsSet = new Set(rsKeys);

const onlyInFrontend = tsKeys.filter((k) => !rsSet.has(k));
const onlyInBackend = rsKeys.filter((k) => !tsSet.has(k));

let ok = true;

if (onlyInFrontend.length > 0) {
  console.error("Keys only in frontend (missing in backend):");
  for (const k of onlyInFrontend) console.error(`  - ${k}`);
  ok = false;
}

if (onlyInBackend.length > 0) {
  console.error("Keys only in backend (missing in frontend):");
  for (const k of onlyInBackend) console.error(`  - ${k}`);
  ok = false;
}

if (ok) {
  console.log(`Setting keys consistent (${tsKeys.length} keys).`);
  process.exit(0);
} else {
  console.error("\nSetting key mismatch between frontend and backend!");
  process.exit(1);
}
