/**
 * check-i18n-unused.js
 *
 * Two-phase check:
 *   Phase 1 — Cross-locale key consistency: verifies all locale files
 *             (zh-CN, en, zh-TW, ja, ko) have identical key structures.
 *   Phase 2 — Unused key detection: uses TypeScript Compiler API to detect
 *             i18n keys defined in zh-CN.ts that are NOT referenced in any
 *             source file under src/.
 *
 * Intelligently handles dynamic keys:
 *   ✅ Literal:     t('common.cancel')              → exact match
 *   ✅ Template:    t(`nav.${key}`)                 → extracts prefix "nav."
 *   ✅ Concat:      t("settings." + variant)        → extracts prefix "settings."
 *   ✅ Hook:        const {t}=useI18n(); t('x.y')   → exact match via AST
 *
 * Output is grouped:
 *   - Confirmed dead (no reference found at all)
 *   - Dynamic prefix matches (informational, not dead)
 *
 * Usage: node scripts/check-i18n-unused.js
 *        exit 0 (informational, never blocks CI)
 */
import { readFileSync, readdirSync } from "node:fs";
import { resolve, dirname, extname, relative } from "node:path";
import { fileURLToPath } from "node:url";
import * as ts from "typescript";

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = resolve(__dirname, "..");

const SRC_DIR = resolve(root, "src");
const I18N_DIR = resolve(root, "src/i18n");
const EXCLUDE_DIRS = new Set(["i18n", "tests"]);

const LOCALES = [
  { name: "zh-CN", file: "zh-CN.ts" },
  { name: "en", file: "en.ts" },
  { name: "zh-TW", file: "zh-TW.ts" },
  { name: "ja", file: "ja.ts" },
  { name: "ko", file: "ko.ts" },
];

const REF_LOCALE = LOCALES[0]; // zh-CN as authority

// ─── Key extraction from locale files ────────────────────────────────────────

function stripTsExport(content) {
  let cleaned = content.replace(/^import\s+.*?;?\s*$/gm, "");
  cleaned = cleaned.replace(/^export\s+type\s+\w+\s*=.*?;?\s*$/gm, "");
  cleaned = cleaned.replace(/^export\s+const\s+\w+(\s*:\s*[^=]+)?\s*=\s*/m, "");
  cleaned = cleaned.trim().replace(/;$/, "");
  return cleaned;
}

function parseObject(content) {
  return Function(`"use strict"; return (${content})`)();
}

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

function extractDefinedKeys(filePath) {
  const raw = readFileSync(filePath, "utf-8");
  const source = stripTsExport(raw);
  const obj = parseObject(source);
  return collectLeafKeys(obj);
}

// ─── Phase 1: Cross-locale key consistency ───────────────────────────────────

function checkLocaleConsistency() {
  const refKeys = extractDefinedKeys(resolve(I18N_DIR, REF_LOCALE.file));
  let hasMismatch = false;

  for (const locale of LOCALES.slice(1)) {
    const localeKeys = extractDefinedKeys(resolve(I18N_DIR, locale.file));
    const missing = [...refKeys].filter((k) => !localeKeys.has(k));
    const extra = [...localeKeys].filter((k) => !refKeys.has(k));

    if (missing.length === 0 && extra.length === 0) {
      console.log(`[i18n:unused] ✅ ${locale.name} keys in sync with ${REF_LOCALE.name} (${localeKeys.size} keys)`);
    } else {
      hasMismatch = true;
      console.error(`[i18n:unused] ❌ ${locale.name} key mismatch with ${REF_LOCALE.name}:`);
      if (missing.length > 0) {
        console.error(`  Missing in ${locale.file} (${missing.length} keys):`);
        for (const key of missing.slice(0, 20)) {
          console.error(`    - ${key}`);
        }
        if (missing.length > 20) console.error(`    ... and ${missing.length - 20} more`);
      }
      if (extra.length > 0) {
        console.error(`  Extra in ${locale.file} (${extra.length} keys):`);
        for (const key of extra.slice(0, 20)) {
          console.error(`    - ${key}`);
        }
        if (extra.length > 20) console.error(`    ... and ${extra.length - 20} more`);
      }
    }
  }

  return hasMismatch;
}

// ─── AST-based reference extraction ──────────────────────────────────────────

/**
 * Extract i18n key references from a single source file using TypeScript AST.
 *
 * Returns:
 *   exactKeys    – Set of fully resolved key paths (literal string arguments)
 *   dynamicPrefixes – Set of known static prefixes from dynamic calls
 */
function extractReferencesFromFile(filePath) {
  const source = readFileSync(filePath, "utf-8");
  const sourceFile = ts.createSourceFile(filePath, source, ts.ScriptTarget.Latest, true);
  const exactKeys = new Set();
  const dynamicPrefixes = new Set();

  function isTFunction(node) {
    // t('...')
    if (ts.isIdentifier(node) && node.text === "t") return true;
    // useI18n().t('...')
    if (ts.isPropertyAccessExpression(node) && ts.isIdentifier(node.name) && node.name.text === "t") {
      // Only match if called like: someThing.t('...')
      // This covers: destructured `t` from useI18n, or useI18n().t(...)
      return true;
    }
    return false;
  }

  function visit(node) {
    if (ts.isCallExpression(node)) {
      const callee = node.expression;
      if (isTFunction(callee)) {
        const arg = node.arguments[0];
        if (arg) {
          if (ts.isStringLiteral(arg)) {
            // t('common.cancel') or t("common.cancel")
            exactKeys.add(arg.text);
          } else if (ts.isNoSubstitutionTemplateLiteral(arg)) {
            // t(`common.cancel`) – static template literal
            exactKeys.add(arg.text);
          } else if (ts.isTemplateExpression(arg)) {
            // t(`settings.${key}`) – template with expression
            const head = arg.head.text.trim();
            if (head) {
              // If the template starts with a non-empty static head like "settings."
              dynamicPrefixes.add(head);
            } else {
              // t(`${variable}`) – fully dynamic, everything could match
              dynamicPrefixes.add("__FULLY_DYNAMIC__");
            }
          } else if (ts.isBinaryExpression(arg) && arg.operatorToken.kind === ts.SyntaxKind.PlusToken) {
            // t("prefix." + variable) – string concatenation
            // Walk left side to find the leftmost string literal
            let leftExpr = arg.left;
            while (ts.isBinaryExpression(leftExpr) && leftExpr.operatorToken.kind === ts.SyntaxKind.PlusToken) {
              leftExpr = arg.left;
            }
            if (ts.isStringLiteral(leftExpr)) {
              dynamicPrefixes.add(leftExpr.text);
            } else if (ts.isTemplateExpression(leftExpr)) {
              const head = leftExpr.head.text.trim();
              if (head) dynamicPrefixes.add(head);
            } else {
              dynamicPrefixes.add("__FULLY_DYNAMIC__");
            }
          } else {
            // t(someVariable) – completely dynamic
            dynamicPrefixes.add("__FULLY_DYNAMIC__");
          }
        }
      }
    }
    ts.forEachChild(node, visit);
  }

  visit(sourceFile);
  return { exactKeys, dynamicPrefixes };
}

// ─── File collector ──────────────────────────────────────────────────────────

function collectSourceFiles(dir, excludeSet) {
  const files = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (!excludeSet.has(entry.name)) {
        files.push(...collectSourceFiles(resolve(dir, entry.name), excludeSet));
      }
    } else if (entry.isFile()) {
      const ext = extname(entry.name);
      if (ext === ".ts" || ext === ".tsx") {
        files.push(resolve(dir, entry.name));
      }
    }
  }
  return files;
}

// ─── Main ───────────────────────────────────────────────────────────────────

function main() {
  // Phase 1: Cross-locale consistency
  const hasMismatch = checkLocaleConsistency();

  // Phase 2: Unused key detection
  const definedKeys = extractDefinedKeys(resolve(I18N_DIR, REF_LOCALE.file));
  console.error(`[i18n:unused] Loaded ${definedKeys.size} keys from ${REF_LOCALE.file}`);

  // Collect source files to scan
  const sourceFiles = collectSourceFiles(SRC_DIR, EXCLUDE_DIRS);
  console.error(`[i18n:unused] Found ${sourceFiles.length} source files to scan`);

  // Extract references via AST
  const exactKeys = new Set();
  const dynamicPrefixes = new Set();

  for (const file of sourceFiles) {
    const refs = extractReferencesFromFile(file);
    for (const k of refs.exactKeys) exactKeys.add(k);
    for (const p of refs.dynamicPrefixes) dynamicPrefixes.add(p);
  }

  console.error(`[i18n:unused] Literal references: ${exactKeys.size} keys`);
  console.error(`[i18n:unused] Dynamic prefixes: ${dynamicPrefixes.size} patterns`);

  // Classify defined keys
  const definitelyDead = []; // No reference of any kind
  const dynamicMatched = []; // Matches a dynamic prefix — informational only

  for (const key of definedKeys) {
    if (exactKeys.has(key)) continue; // Directly referenced, alive

    // Check if any dynamic prefix matches
    const matchedByDynamic = [...dynamicPrefixes].some((prefix) => {
      if (prefix === "__FULLY_DYNAMIC__") return true;
      return key.startsWith(prefix);
    });

    if (matchedByDynamic) {
      dynamicMatched.push(key);
    } else {
      definitelyDead.push(key);
    }
  }

  definitelyDead.sort();
  dynamicMatched.sort();

  // Output
  const counted = relative(root, SRC_DIR);
  console.log(`[i18n:unused] Scanned ${sourceFiles.length} files in ${counted}/`);

  if (definitelyDead.length === 0) {
    console.log(`[i18n:unused] ✅ No confirmed dead keys found`);
  } else {
    console.log(`[i18n:unused] 🔴 Confirmed dead keys (${definitelyDead.length}):`);
    for (const key of definitelyDead) {
      console.log(`  - ${key}`);
    }
  }

  if (dynamicMatched.length > 0) {
    console.log(`\n[i18n:unused] ⚠️  Dynamic-matched keys (${dynamicMatched.length}) — review if still needed:`);
    // Group by prefix for readability
    const groups = {};
    for (const key of dynamicMatched) {
      const prefix = key.split(".").slice(0, 2).join(".") + ".*";
      if (!groups[prefix]) groups[prefix] = [];
      groups[prefix].push(key);
    }
    for (const [prefix, keys] of Object.entries(groups)) {
      console.log(`  [${prefix}] ${keys.length} key(s)`);
    }
  }

  // Always exit 0 — this is an informational tool, never blocks
  process.exit(0);
}

main();
