#!/usr/bin/env node
import { readFileSync } from "fs";
import { join, dirname } from "path";
import { fileURLToPath } from "url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, "..");

const TS_CONSTANTS_PATH = join(ROOT, "src", "constants", "limits.ts");
const RUST_CONSTANTS_PATH = join(ROOT, "src-tauri", "src", "database", "constants.rs");

function parseTsConstants(content) {
  const result = {};
  const lines = content.split("\n");
  for (const line of lines) {
    const match = line.match(/export\s+const\s+(\w+)\s*=\s*(.+?);/);
    if (match) {
      const [, name, rawValue] = match;
      if (rawValue.includes("*")) {
        result[name] = eval(rawValue);
      } else if (rawValue.startsWith('"') || rawValue.startsWith("'")) {
        result[name] = rawValue.slice(1, -1);
      } else {
        result[name] = Number(rawValue);
      }
    }
  }
  return result;
}

function parseRustConstants(content) {
  const result = {};
  const lines = content.split("\n");
  for (const line of lines) {
    const match = line.match(/pub\(crate\)\s+const\s+(\w+):\s+usize\s*=\s*(.+?);/);
    if (match) {
      const [, name, rawValue] = match;
      if (rawValue.includes("*")) {
        result[name] = eval(rawValue);
      } else {
        result[name] = Number(rawValue);
      }
    }
  }
  return result;
}

const TS = parseTsConstants(readFileSync(TS_CONSTANTS_PATH, "utf-8"));
const Rust = parseRustConstants(readFileSync(RUST_CONSTANTS_PATH, "utf-8"));

const MAPPINGS = [
  ["MAX_LIBRARY_NAME", TS.MAX_LIBRARY_NAME, Rust.MAX_LIBRARY_NAME],
  ["MAX_TEXT_LENGTH", TS.MAX_TEXT_LENGTH, Rust.MAX_TEXT_LENGTH],
  ["MAX_NOTE_LENGTH", TS.MAX_NOTE_LENGTH, Rust.MAX_NOTE_LENGTH],
  ["MAX_TAGS_PER_CONTENT", TS.MAX_TAGS_PER_CONTENT, Rust.MAX_TAGS_PER_CONTENT],
  ["MAX_TAG_LENGTH", TS.MAX_TAG_LENGTH, Rust.MAX_TAG_LENGTH],
  ["MAX_RAPID_ALIAS_LENGTH", TS.MAX_RAPID_ALIAS_LENGTH, Rust.MAX_RAPID_ALIAS_LENGTH],
];

let allMatch = true;
for (const [name, tsVal, rustVal] of MAPPINGS) {
  if (tsVal !== rustVal) {
    console.error(`MISMATCH: ${name}`);
    console.error(`  Frontend (TypeScript): ${tsVal}`);
    console.error(`  Backend (Rust):         ${rustVal}`);
    allMatch = false;
  } else {
    console.log(`OK: ${name} = ${tsVal}`);
  }
}

if (!allMatch) {
  console.error("\nConstants mismatch detected!");
  process.exit(1);
} else {
  console.log("\nAll constants match.");
  process.exit(0);
}
