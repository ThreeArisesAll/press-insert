/**
 * check-i18n-keys.js
 *
 * Compares key structures and template variables across ALL locale files
 * (zh-CN.ts, en.ts, zh-TW.ts, ja.ts, ko.ts).
 * Uses zh-CN.ts as the authoritative key source.
 * Fails with exit code 1 if:
 *   - Any locale is missing keys present in zh-CN.ts or has extra keys
 *   - The same key uses different template variable names across locales
 *
 * Usage: node scripts/check-i18n-keys.js
 */
import { readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = resolve(__dirname, "..");

const LOCALES = [
  { name: "zh-CN", file: "zh-CN.ts" },
  { name: "en", file: "en.ts" },
  { name: "zh-TW", file: "zh-TW.ts" },
  { name: "ja", file: "ja.ts" },
  { name: "ko", file: "ko.ts" },
];

const REF_LOCALE = LOCALES[0]; // zh-CN as authority

/**
 * Strip TypeScript-specific syntax and extract the raw object literal from an i18n file.
 */
function stripTsExport(content) {
  // Remove import lines
  let cleaned = content.replace(/^import\s+.*?;?\s*$/gm, "");
  // Remove `export type I18nMessages = typeof en;` and similar type exports
  cleaned = cleaned.replace(/^export\s+type\s+\w+\s*=.*?;?\s*$/gm, "");
  // Remove `export const zh: I18nMessages = ` or `export const en: typeof zhCN = ` prefix
  cleaned = cleaned.replace(/^export\s+const\s+\w+(\s*:\s*[^=]+)?\s*=\s*/m, "");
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
  // Load all locale data
  const localeData = new Map();
  for (const locale of LOCALES) {
    const filePath = resolve(root, "src/i18n", locale.file);
    localeData.set(locale.name, { keys: extractKeys(filePath), values: extractKeyValues(filePath) });
  }

  // Print key counts
  const counts = [...LOCALES].map((l) => `${l.name}: ${localeData.get(l.name).keys.size} keys`).join(", ");
  console.log(`[i18n:check] ${counts}`);

  const refKeys = localeData.get(REF_LOCALE.name).keys;
  let hasError = false;

  // --- Key structure check: each locale vs reference ---
  for (const locale of LOCALES.slice(1)) {
    const localeKeys = localeData.get(locale.name).keys;
    const missingInLocale = [...refKeys].filter((k) => !localeKeys.has(k));
    const extraInLocale = [...localeKeys].filter((k) => !refKeys.has(k));

    if (missingInLocale.length === 0 && extraInLocale.length === 0) {
      console.log(`[i18n:check] ✅ ${locale.name} keys in sync with ${REF_LOCALE.name}`);
    } else {
      hasError = true;
      console.error(`[i18n:check] ❌ ${locale.name} key mismatch with ${REF_LOCALE.name}:`);

      if (missingInLocale.length > 0) {
        console.error(`\n  Missing in ${locale.file} (present in ${REF_LOCALE.file}):`);
        for (const key of missingInLocale) {
          console.error(`    - ${key}`);
        }
      }

      if (extraInLocale.length > 0) {
        console.error(`\n  Extra in ${locale.file} (not in ${REF_LOCALE.file}):`);
        for (const key of extraInLocale) {
          console.error(`    - ${key}`);
        }
      }
    }
  }

  // --- Template variable consistency check across all locales ---
  const refValues = localeData.get(REF_LOCALE.name).values;

  for (const locale of LOCALES.slice(1)) {
    const localeValues = localeData.get(locale.name).values;
    const tvMismatches = [];

    for (const [path, refValue] of refValues) {
      if (localeValues.has(path)) {
        const refVars = extractTemplateVars(refValue);
        const localeVars = extractTemplateVars(localeValues.get(path));

        if (refVars.size > 0 || localeVars.size > 0) {
          const refArray = [...refVars].sort();
          const localeArray = [...localeVars].sort();
          if (refArray.length !== localeArray.length || !refArray.every((v, i) => v === localeArray[i])) {
            tvMismatches.push({ path, refVars, localeVars });
          }
        }
      }
    }

    if (tvMismatches.length === 0) {
      console.log(`[i18n:check] ✅ ${locale.name} template variables in sync`);
    } else {
      hasError = true;
      console.error(`[i18n:check] ❌ ${locale.name} template variable mismatch:`);
      for (const { path, refVars, localeVars } of tvMismatches) {
        const refList = [...refVars].sort().join(", ");
        const localeList = [...localeVars].sort().join(", ");
        console.error(`  - ${path}: ${REF_LOCALE.name} has {${refList}}, ${locale.name} has {${localeList}}`);
      }
    }
  }

  if (hasError) {
    process.exit(1);
  }
}

main();
