/**
 * platform-compare.js
 *
 * Scans the Rust backend for platform-specific code and generates a comparison
 * report between macOS and Windows implementations.
 *
 * Usage:
 *   node scripts/platform-compare.js           — full compare report
 *   node scripts/platform-compare.js diff      — diff report (added/removed only)
 *   node scripts/platform-compare.js progress  — progress summary
 */

import { readFileSync, readdirSync, statSync, existsSync, writeFileSync, mkdirSync } from "node:fs";
import { resolve, dirname, relative, join } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = resolve(__dirname, "..");
const src = join(root, "src-tauri", "src");
const docs = join(root, "docs", "platform-sync");

// ---------------------------------------------------------------------------
// Platform pair definitions
// ---------------------------------------------------------------------------

/** Known file pairs: [<macos_file>, <windows_file>] */
const KNOWN_PAIRS = [
  [join(src, "pi_trigger", "macos_impl.rs"), join(src, "pi_trigger", "windows_impl.rs")],
  [join(src, "screenshot", "macos_impl.rs"), join(src, "screenshot", "windows_impl.rs")],
  [join(src, "clipboard", "manager", "macos.rs"), join(src, "clipboard", "manager", "windows.rs")],
  [join(src, "shortcut", "foreground", "macos.rs"), join(src, "shortcut", "foreground", "windows.rs")],
];

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function readFile(path) {
  try {
    return readFileSync(path, "utf-8");
  } catch {
    return null;
  }
}

function listRustFiles(dir) {
  const result = [];
  if (!existsSync(dir)) return result;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      result.push(...listRustFiles(full));
    } else if (entry.name.endsWith(".rs")) {
      result.push(full);
    }
  }
  return result;
}

/** Extract public function signatures from Rust source */
function extractPubFns(source) {
  const fns = [];
  const re = /pub(?:\s*\(crate\))?\s+fn\s+(\w+)\s*\(/g;
  let m;
  while ((m = re.exec(source)) !== null) {
    fns.push(m[1]);
  }
  return fns;
}

/** Extract const declarations */
function extractConsts(source) {
  const consts = [];
  const re = /pub(?:\s*\(crate\))?\s+const\s+(\w+)\s*[:=]/g;
  let m;
  while ((m = re.exec(source)) !== null) {
    consts.push(m[1]);
  }
  return consts;
}

/** Count #[cfg(target_os = "macos")] / #[cfg(windows)] / #[cfg(not(any( ... */
function countCfgBlocks(filePath) {
  const source = readFile(filePath);
  if (!source) return { macos: 0, windows: 0, total: 0 };
  const macos = (source.match(/#\[cfg\(target_os\s*=\s*"macos"\)\]/g) || []).length;
  const windows = (source.match(/#\[cfg\(windows\)\]/g) || []).length;
  // Count non-macos, non-windows cfg blocks (unsupported / linux)
  const other = (source.match(/#\[cfg\(not\(any\(/g) || []).length;
  return { macos, windows, other, total: macos + windows + other };
}

// ---------------------------------------------------------------------------
// Pair comparison
// ---------------------------------------------------------------------------

function comparePair(macosPath, windowsPath) {
  const macosSrc = readFile(macosPath);
  const winSrc = readFile(windowsPath);

  const macosExists = macosSrc !== null;
  const winExists = winSrc !== null;

  const macosFns = macosExists ? extractPubFns(macosSrc) : [];
  const winFns = winExists ? extractPubFns(winSrc) : [];
  const macosConsts = macosExists ? extractConsts(macosSrc) : [];
  const winConsts = winExists ? extractConsts(winSrc) : [];

  const relMacos = relative(src, macosPath);
  const relWin = relative(src, windowsPath);

  const onlyMacos = macosFns.filter((f) => !winFns.includes(f));
  const onlyWin = winFns.filter((f) => !macosFns.includes(f));
  const commonFns = macosFns.filter((f) => winFns.includes(f));

  const onlyMacosConsts = macosConsts.filter((c) => !winConsts.includes(c));
  const onlyWinConsts = winConsts.filter((c) => !macosConsts.includes(c));

  return {
    macosPath: relMacos,
    windowsPath: relWin,
    macosExists,
    winExists,
    macosFnCount: macosFns.length,
    winFnCount: winFns.length,
    commonFns,
    onlyMacos,
    onlyWin,
    onlyMacosConsts,
    onlyWinConsts,
    isSynced: onlyMacos.length === 0 && onlyWin.length === 0,
  };
}

// ---------------------------------------------------------------------------
// Full project scan
// ---------------------------------------------------------------------------

function scanAllCfgBlocks() {
  const files = listRustFiles(src);
  const results = [];
  let totalCfg = { macos: 0, windows: 0, other: 0, total: 0 };

  for (const file of files) {
    const counts = countCfgBlocks(file);
    if (counts.total > 0) {
      results.push({ file: relative(src, file), ...counts });
      totalCfg.macos += counts.macos;
      totalCfg.windows += counts.windows;
      totalCfg.other += counts.other;
      totalCfg.total += counts.total;
    }
  }

  return { files: results, totals: totalCfg };
}

function findSinglePlatformFiles() {
  const allFiles = listRustFiles(src);
  const macosOnly = [];
  const winOnly = [];

  // Build set of files that are part of known pairs (to exclude)
  const pairedFiles = new Set();
  for (const [macos, win] of KNOWN_PAIRS) {
    pairedFiles.add(macos);
    pairedFiles.add(win);
  }

  for (const file of allFiles) {
    const source = readFile(file);
    if (!source) continue;
    const relPath = relative(src, file);

    const hasMacosOnly =
      /#!\[cfg\(target_os\s*=\s*"macos"\)\]/.test(source) &&
      !/#!\[cfg\(windows\)\]/.test(source) &&
      !/impl.*mod/.test(relPath);
    const hasWinOnly =
      /#!\[cfg\(windows\)\]/.test(source) &&
      !/#!\[cfg\(target_os\s*=\s*"macos"\)\]/.test(source) &&
      !/impl.*mod/.test(relPath);

    if (hasMacosOnly && !pairedFiles.has(file)) macosOnly.push(relPath);
    if (hasWinOnly && !pairedFiles.has(file)) winOnly.push(relPath);
  }

  // Add known single-platform files
  const knownMacosOnly = ["trackpad_gesture.rs"];
  const knownWinOnly = [
    "windows_ime_profile.rs",
    "windows_ime_ipc.rs",
    "windows_ime_protocol.rs",
    "windows_ime_session.rs",
  ];

  for (const f of knownMacosOnly) {
    if (!macosOnly.includes(f)) macosOnly.push(f);
  }
  for (const f of knownWinOnly) {
    if (!winOnly.includes(f)) winOnly.push(f);
  }

  return { macosOnly, winOnly };
}

// ---------------------------------------------------------------------------
// Report generation
// ---------------------------------------------------------------------------

function generateCompareReport() {
  const pairResults = KNOWN_PAIRS.map(([macos, win]) => comparePair(macos, win));
  const cfgScan = scanAllCfgBlocks();
  const singlePlatform = findSinglePlatformFiles();

  const lines = [];

  lines.push("=".repeat(70));
  lines.push("  PressInsert Platform Code Diff Report");
  lines.push(`  Generated: ${new Date().toISOString().slice(0, 19).replace("T", " ")}`);
  lines.push("=".repeat(70));
  lines.push("");

  // Summary
  const syncedCount = pairResults.filter((p) => p.isSynced).length;
  const totalPairs = pairResults.length;
  lines.push(`  Platform file pairs: ${syncedCount}/${totalPairs} in sync`);
  lines.push("");

  // Pair details
  for (const p of pairResults) {
    const status = p.isSynced ? "✅ SYNCED" : "⚠️  DRIFT";
    lines.push(`  ${status}  ${p.macosPath} ↔ ${p.windowsPath}`);
    if (!p.isSynced) {
      if (p.onlyMacos.length > 0) {
        lines.push(`    Only in macOS: ${p.onlyMacos.join(", ")}`);
      }
      if (p.onlyWin.length > 0) {
        lines.push(`    Only in Windows: ${p.onlyWin.join(", ")}`);
      }
      if (p.onlyMacosConsts.length > 0) {
        lines.push(`    macOS-only consts: ${p.onlyMacosConsts.join(", ")}`);
      }
      if (p.onlyWinConsts.length > 0) {
        lines.push(`    Windows-only consts: ${p.onlyWinConsts.join(", ")}`);
      }
    }
  }

  lines.push("");
  lines.push("-".repeat(70));
  lines.push("  Conditional compilation summary");
  lines.push("-".repeat(70));
  lines.push(`  Total cfg blocks: ${cfgScan.totals.total}`);
  lines.push(`    macOS  : ${cfgScan.totals.macos}`);
  lines.push(`    Windows: ${cfgScan.totals.windows}`);
  lines.push(`    Other  : ${cfgScan.totals.other}`);
  lines.push("");

  lines.push("-".repeat(70));
  lines.push("  Single-platform files (no counterpart)");
  lines.push("-".repeat(70));
  lines.push(`  macOS-only: ${singlePlatform.macosOnly.length}`);
  for (const f of singlePlatform.macosOnly) {
    lines.push(`    - ${f}`);
  }
  lines.push(`  Windows-only: ${singlePlatform.winOnly.length}`);
  for (const f of singlePlatform.winOnly) {
    lines.push(`    - ${f}`);
  }

  lines.push("");
  lines.push("=".repeat(70));
  lines.push("  End of report");
  lines.push("=".repeat(70));

  return lines.join("\n");
}

function generateDiffReport() {
  const pairResults = KNOWN_PAIRS.map(([macos, win]) => comparePair(macos, win));
  const lines = [];

  lines.push("Platform Code Diff (added / removed functions)");
  lines.push("=".repeat(50));

  let hasChanges = false;
  for (const p of pairResults) {
    if (p.isSynced) continue;
    hasChanges = true;
    lines.push(`\n${p.macosPath} ↔ ${p.windowsPath}`);
    for (const fn of p.onlyMacos) lines.push(`  + macOS : ${fn}`);
    for (const fn of p.onlyWin) lines.push(`  + Win   : ${fn}`);
    for (const c of p.onlyMacosConsts) lines.push(`  + macOS const: ${c}`);
    for (const c of p.onlyWinConsts) lines.push(`  + Win   const: ${c}`);
  }

  if (!hasChanges) {
    lines.push("\nAll platform pairs are in sync.");
  }

  return lines.join("\n");
}

function generateProgressReport() {
  const pairResults = KNOWN_PAIRS.map(([macos, win]) => comparePair(macos, win));
  const cfgScan = scanAllCfgBlocks();
  const singlePlatform = findSinglePlatformFiles();

  const syncedCount = pairResults.filter((p) => p.isSynced).length;
  const totalPairs = pairResults.length;
  const driftPairs = pairResults.filter((p) => !p.isSynced);

  const lines = [];

  lines.push("# Platform Sync Progress Report");
  lines.push("");
  lines.push(`Generated: ${new Date().toISOString().slice(0, 10)}`);
  lines.push("");

  lines.push("## Summary");
  lines.push("");
  lines.push(`- Platform file pairs: **${syncedCount}/${totalPairs}** in sync`);
  lines.push(`- Total \`cfg\` blocks: **${cfgScan.totals.total}**`);
  lines.push(`  - macOS: ${cfgScan.totals.macos}, Windows: ${cfgScan.totals.windows}, Other: ${cfgScan.totals.other}`);
  lines.push("");

  if (driftPairs.length > 0) {
    lines.push("## Pairs with drift");
    lines.push("");
    for (const p of driftPairs) {
      lines.push(`### \`${p.macosPath}\` ↔ \`${p.windowsPath}\``);
      if (p.onlyMacos.length > 0) {
        lines.push(`- macOS-only fns: \`${p.onlyMacos.join("`, `")}\``);
      }
      if (p.onlyWin.length > 0) {
        lines.push(`- Windows-only fns: \`${p.onlyWin.join("`, `")}\``);
      }
      lines.push("");
    }
  }

  lines.push("## MacOS-only files");
  lines.push("");
  for (const f of singlePlatform.macosOnly) {
    lines.push(`- \`${f}\``);
  }

  lines.push("");
  lines.push("## Windows-only files");
  lines.push("");
  for (const f of singlePlatform.winOnly) {
    lines.push(`- \`${f}\``);
  }

  lines.push("");

  return lines.join("\n");
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

const mode = process.argv[2] || "compare";

if (mode === "diff") {
  console.log(generateDiffReport());
} else if (mode === "progress") {
  const report = generateProgressReport();
  const reportPath = join(docs, "progress-report.md");
  mkdirSync(docs, { recursive: true });
  writeFileSync(reportPath, report, "utf-8");
  console.log(report);
  console.log(`\nReport saved to: ${relative(root, reportPath)}`);
} else {
  console.log(generateCompareReport());
}
