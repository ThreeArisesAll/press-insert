/**
 * check-i18n-keys.js
 *
 * Compares key structures and template variables between zh.ts and en.ts i18n files.
 * Fails with exit code 1 if:
 *   - Any key is in one file but not the other
 *   - The same key uses different template variable names in the two files
 *
 * Usage: node scripts/check-i18n-keys.js
 */
import { readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = resolve(__dirname, "..");

const EN_PATH = resolve(root, "src/i18n/en.ts");
const ZH_PATH = resolve(root, "src/i18n/zh.ts");

/**
 * Strip TypeScript-specific syntax and extract the raw object literal from an i18n file.
 */
function stripTsExport(content) {
  // Remove import lines
  let cleaned = content.replace(/^import\s+.*?;?\s*$/gm, "");
  // Remove `export type I18nMessages = typeof en;` and similar type exports
  cleaned = cleaned.replace(/^export\s+type\s+\w+\s*=.*?;?\s*$/gm, "");
  // Remove `export const zh: I18nMessages = ` prefix
  cleaned = cleaned.replace(/^export\s+const\s+\w+(\s*:\s*\w+)?\s*=\s*/m, "");
  // Remove trailing semicolons
  cleaned = cleaned.trim().replace(/;$/, "");
  return cleaned;
}

/**
 * Recursively extract all leaf key paths from a parsed nested object.
 * Returns a Set of dot-notation paths (e.g. "common.cancel").
 */
function collectLeafKeys(obj, prefix = "") {
  const keys = new Set();
  for (const [k, v] of Object.entries(obj)) {
    const path = prefix ? `${prefix}.${k}` : k;
    if (typeof v === "object" && v !== null && !Array.isArray(v)) {
      for (const child of collectLeafKeys(v, path)) {
        keys.add(child);
      }
    } else {
      keys.add(path);
    }
  }
  return keys;
}

/**
 * Recursively collect leaf keys with their string values.
 * Returns a Map of dot-notation path -> string value.
 */
function collectKeyValues(obj, prefix = "") {
  const map = new Map();
  for (const [k, v] of Object.entries(obj)) {
    const path = prefix ? `${prefix}.${k}` : k;
    if (typeof v === "object" && v !== null && !Array.isArray(v)) {
      for (const [childPath, childValue] of collectKeyValues(v, path)) {
        map.set(childPath, childValue);
      }
    } else {
      map.set(path, String(v));
    }
  }
  return map;
}

/**
 * Safely parse an object literal string into a JavaScript object.
 */
function parseObject(content) {
  // Use Function constructor for safe evaluation in strict mode
  return Function(`"use strict"; return (${content})`)();
}

function extractKeys(filePath) {
  const raw = readFileSync(filePath, "utf-8");
  const source = stripTsExport(raw);
  const obj = parseObject(source);
  return collectLeafKeys(obj);
}

function extractKeyValues(filePath) {
  const raw = readFileSync(filePath, "utf-8");
  const source = stripTsExport(raw);
  const obj = parseObject(source);
  return collectKeyValues(obj);
}

/**
 * Extract all {{variable}} template variable names from a string.
 * Returns a Set of variable names (e.g. "name", "count").
 */
function extractTemplateVars(str) {
  const regex = /\{\{(\w+)\}\}/g;
  const vars = new Set();
  let match;
  while ((match = regex.exec(str)) !== null) {
    vars.add(match[1]);
  }
  return vars;
}

function main() {
  const enKeys = extractKeys(EN_PATH);
  const zhKeys = extractKeys(ZH_PATH);

  const enOnly = [...enKeys].filter((k) => !zhKeys.has(k));
  const zhOnly = [...zhKeys].filter((k) => !enKeys.has(k));

  console.log(`[i18n:check] en.ts: ${enKeys.size} keys, zh.ts: ${zhKeys.size} keys`);

  let hasError = false;

  // --- Key structure check ---
  if (enOnly.length === 0 && zhOnly.length === 0) {
    console.log(`[i18n:check] ✅ Keys in sync`);
  } else {
    hasError = true;
    console.error(`[i18n:check] ❌ Key mismatch detected:`);

    if (enOnly.length > 0) {
      console.error(`\n  Missing in zh.ts (present in en.ts):`);
      for (const key of enOnly) {
        console.error(`    - ${key}`);
      }
    }

    if (zhOnly.length > 0) {
      console.error(`\n  Missing in en.ts (present in zh.ts):`);
      for (const key of zhOnly) {
        console.error(`    - ${key}`);
      }
    }
  }

  // --- Template variable consistency check ---
  const enValues = extractKeyValues(EN_PATH);
  const zhValues = extractKeyValues(ZH_PATH);

  const tvMismatches = [];

  // Only check keys that exist in both files
  for (const [path, enValue] of enValues) {
    if (zhValues.has(path)) {
      const enVars = extractTemplateVars(enValue);
      const zhVars = extractTemplateVars(zhValues.get(path));

      // Only compare if at least one side has template variables
      if (enVars.size > 0 || zhVars.size > 0) {
        // Check if variable sets differ
        const enArray = [...enVars].sort();
        const zhArray = [...zhVars].sort();
        if (enArray.length !== zhArray.length || !enArray.every((v, i) => v === zhArray[i])) {
          tvMismatches.push({ path, enVars, zhVars });
        }
      }
    }
  }

  if (tvMismatches.length === 0) {
    console.log(`[i18n:check] ✅ Template variables in sync`);
  } else {
    hasError = true;
    console.error(`[i18n:check] ❌ Template variable mismatch:`);
    for (const { path, enVars, zhVars } of tvMismatches) {
      const enList = [...enVars].sort().join(", ");
      const zhList = [...zhVars].sort().join(", ");
      console.error(`  - ${path}: en has {${enList}}, zh has {${zhList}}`);
    }
  }

  if (hasError) {
    process.exit(1);
  }
}

main();
