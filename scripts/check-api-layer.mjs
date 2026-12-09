#!/usr/bin/env node

/**
 * Check that no production code outside src/api/ directly calls Tauri's invoke().
 *
 * All Tauri backend calls should go through the API layer (src/api/) so that
 * command names, parameter shapes, and return types are centrally managed.
 *
 * Exempt paths: src/api/, src/tests/
 *
 * The primitive `invokeOrMock` lives in src/api/_invoke.ts; domain wrappers in
 * src/api/<domain>.ts are the only legitimate `invoke` call sites.
 */

import { readdir, readFile } from "node:fs/promises";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const SRC = join(ROOT, "src");

// Match both `invoke(` (direct) and `invoke<T>(` (generic) call forms.
// `invoke` must appear as a word boundary; an optional `<...>` generic arg may
// sit between the identifier and the opening paren.
const INVOKE_RE = /\binvoke(?:<[^>]+>)?\s*\(/;

/** True if a line is a comment (so a match inside it is a false positive). */
function isCommentLine(line) {
  const s = line.trim();
  if (!s) return true;
  // Full-line comments: // line comments, * / /* JSDoc/block-comment continuation lines.
  if (s.startsWith("//") || s.startsWith("*") || s.startsWith("/*") || s.startsWith("*/")) {
    return true;
  }
  return false;
}

/** Recursively collect .ts/.tsx files, skipping exempt dirs. */
async function collectFiles(dir, files = []) {
  const entries = await readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    if (entry.isDirectory()) {
      const sub = join(dir, entry.name);
      // Skip exempt directories
      if (sub === join(SRC, "api") || sub === join(SRC, "tests")) continue;
      await collectFiles(sub, files);
    } else if (/\.[jt]sx?$/.test(entry.name)) {
      files.push(join(dir, entry.name));
    }
  }
  return files;
}

const files = await collectFiles(SRC);
const violations = [];

await Promise.all(
  files.map(async (filePath) => {
    const content = await readFile(filePath, "utf-8");
    const lines = content.split("\n");
    for (let i = 0; i < lines.length; i++) {
      if (isCommentLine(lines[i])) continue;
      if (INVOKE_RE.test(lines[i])) {
        violations.push({ file: relative(ROOT, filePath), line: i + 1, content: lines[i].trim() });
      }
    }
  }),
);

if (violations.length > 0) {
  console.error("❌ Direct invoke() calls found outside src/api/:\n");
  for (const v of violations) {
    console.error(`  ${v.file}:${v.line}: ${v.content}`);
  }
  console.error(
    "\nAll Tauri invoke() calls must go through src/api/. " +
      "Add a wrapper function in the appropriate src/api/<domain>.ts and import it instead.",
  );
  process.exit(1);
}

console.log("✅ No direct invoke() calls outside src/api/");
process.exit(0);
