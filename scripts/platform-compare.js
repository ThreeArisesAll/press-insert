import { readFileSync, writeFileSync, readdirSync, statSync } from "node:fs";
import { resolve, join, dirname, basename } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, "..");
const REPORT_PATH = resolve(__dirname, "../docs/platform-sync/platform-diff-report.md");

const PLATFORM_FILES = {
  unix: ["src-tauri/src/pi_trigger/unix_impl.rs"],
  windows: ["src-tauri/src/pi_trigger/windows_impl.rs"],
};

const COMMON_FILES = [
  "src-tauri/src/pi_trigger/mod.rs",
  "src-tauri/src/pi_trigger/insert.rs",
  "src-tauri/src/pi_trigger/parsing.rs",
  "src-tauri/src/pi_trigger/template.rs",
  "src-tauri/src/pi_trigger/types.rs",
  "src-tauri/src/clipboard/manager.rs",
  "src-tauri/src/clipboard/mod.rs",
  "src-tauri/src/shortcut/mod.rs",
  "src-tauri/src/shortcut/types.rs",
];

function readJson(filePath) {
  try {
    return JSON.parse(readFileSync(filePath, "utf8"));
  } catch {
    return null;
  }
}

function readFile(filePath) {
  try {
    return readFileSync(filePath, "utf8");
  } catch {
    return null;
  }
}

function getLineCount(content) {
  if (!content) return 0;
  return content.split("\n").length;
}

function countFunctions(content) {
  if (!content) return 0;
  const fnMatches = content.match(/^fn\s+\w+/gm);
  return fnMatches ? fnMatches.length : 0;
}

function extractPublicFunctions(content) {
  if (!content) return [];
  const fnMatches = content.match(/^pub(?:\s+\([^)]+\))?\s+fn\s+(\w+)/gm) || [];
  return fnMatches
    .map((m) => {
      const match = m.match(/fn\s+(\w+)/);
      return match ? match[1] : null;
    })
    .filter(Boolean);
}

function extractImports(content) {
  if (!content) return [];
  const importMatches = content.match(/^use\s+[^;]+;/gm) || [];
  return importMatches.map((m) => m.trim());
}

function extractPlatformConditionals(content) {
  if (!content) return [];
  const matches = content.match(/#\[cfg\([^)]+\)\][\s\S]*?(?=#\[cfg\]|$)/g) || [];
  return matches.map((m) => {
    const cfgMatch = m.match(/#\[cfg\(([^)]+)\)\]/);
    return { condition: cfgMatch ? cfgMatch[1] : "unknown", lines: m.split("\n").length };
  });
}

function parseCargoTomlDeps(content) {
  if (!content) return { windows: [], macos: [], common: [] };
  const windows = [];
  const macos = [];
  const common = [];
  const lines = content.split("\n");
  let inDepsSection = false;
  let currentTarget = null;

  for (const line of lines) {
    if (line.startsWith("[dependencies]")) {
      inDepsSection = true;
      currentTarget = null;
      continue;
    }

    const targetMatch = line.match(/^\[target\.'([^']+)'\.dependencies\]$/);
    if (targetMatch) {
      currentTarget = targetMatch[1];
      continue;
    }

    if (line.startsWith("[") && !line.startsWith("[target")) {
      inDepsSection = false;
      currentTarget = null;
    }

    const depMatch = line.match(/^([\w-]+)\s*=/);
    if (!depMatch) continue;

    const depName = depMatch[1];
    if (["features", "default"].includes(depName)) continue;

    const isMacos = currentTarget?.includes("macos");
    const isWindows = currentTarget?.includes("windows");
    const isAny = currentTarget?.includes("any(");

    if (isAny && (isMacos || isWindows)) {
      if (!macos.includes(depName)) macos.push(depName);
      if (!windows.includes(depName)) windows.push(depName);
    } else if (isWindows && !isAny) {
      if (!windows.includes(depName)) windows.push(depName);
    } else if (isMacos && !isAny) {
      if (!macos.includes(depName)) macos.push(depName);
    } else if (inDepsSection) {
      if (!common.includes(depName)) common.push(depName);
    }
  }

  return { windows, macos, common };
}

function getBuildCommands(packageJson) {
  const scripts = packageJson?.scripts || {};
  return {
    dev: scripts["tauri:dev"] || null,
    buildWin: scripts["tauri:build:win"] || null,
    buildMac: scripts["tauri:build:mac"] || null,
    build: scripts["tauri:build"] || null,
  };
}

function generateDiffReport() {
  const cargoToml = readFile(resolve(ROOT, "src-tauri/Cargo.toml"));
  const packageJson = readJson(resolve(ROOT, "package.json"));
  const deps = parseCargoTomlDeps(cargoToml);
  const buildCmds = getBuildCommands(packageJson);

  const unixFiles = PLATFORM_FILES.unix.map((f) => ({ path: f, content: readFile(resolve(ROOT, f)) }));

  const windowsFiles = PLATFORM_FILES.windows.map((f) => ({ path: f, content: readFile(resolve(ROOT, f)) }));

  const unixStats = unixFiles.map((f) => ({
    path: f.path,
    lines: getLineCount(f.content),
    functions: countFunctions(f.content),
    publicFns: extractPublicFunctions(f.content),
    imports: extractImports(f.content),
    conditionals: extractPlatformConditionals(f.content),
  }));

  const windowsStats = windowsFiles.map((f) => ({
    path: f.path,
    lines: getLineCount(f.content),
    functions: countFunctions(f.content),
    publicFns: extractPublicFunctions(f.content),
    imports: extractImports(f.content),
    conditionals: extractPlatformConditionals(f.content),
  }));

  const commonStats = COMMON_FILES.map((f) => ({ path: f, lines: getLineCount(readFile(resolve(ROOT, f))) }));

  const unixTotalLines = unixStats.reduce((sum, f) => sum + f.lines, 0);
  const windowsTotalLines = windowsStats.reduce((sum, f) => sum + f.lines, 0);
  const commonTotalLines = commonStats.reduce((sum, f) => sum + f.lines, 0);

  const timestamp = new Date().toISOString().replace(/T/g, " ").slice(0, 19);

  let report = `# Platform Diff Report

> Generated at: ${timestamp}

## Summary

| Metric | macOS | Windows | Delta |
|--------|-------|---------|-------|
| Platform-specific code lines | ${unixTotalLines} | ${windowsTotalLines} | ${Math.abs(unixTotalLines - windowsTotalLines)} |
| Platform-specific files | ${unixStats.length} | ${windowsStats.length} | ${Math.abs(unixStats.length - windowsStats.length)} |
| Common/shared files | ${commonStats.length} | ${commonStats.length} | 0 |
| Total managed lines | ${unixTotalLines + windowsTotalLines + commonTotalLines} | - | - |

## Dependencies

### Platform-Specific Dependencies

| Dependency | macOS | Windows |
|------------|-------|---------|
${(() => {
  const shared = deps.macos.filter((d) => deps.windows.includes(d));
  const macosOnly = deps.macos.filter((d) => !deps.windows.includes(d));
  const windowsOnly = deps.windows.filter((d) => !deps.macos.includes(d));
  const rows = [
    ...macosOnly.map((d) => `| ${d} | ✅ | ❌ |`),
    ...windowsOnly.map((d) => `| ${d} | ❌ | ✅ |`),
    ...shared.map((d) => `| ${d} | ✅ | ✅ |`),
  ];
  return rows.join("\n");
})()}

### Common Dependencies (top 10)

${deps.common
  .slice(0, 10)
  .map((d) => `- ${d}`)
  .join("\n")}

## Build Commands

| Command | Status |
|---------|--------|
| \`tauri:dev\` | ${buildCmds.dev ? `✅ ${buildCmds.dev}` : "❌ Missing"} |
| \`tauri:build:win\` | ${buildCmds.buildWin ? `✅ ${buildCmds.buildWin}` : "❌ Missing"} |
| \`tauri:build:mac\` | ${buildCmds.buildMac ? `✅ ${buildCmds.buildMac}` : "❌ Missing"} |

## Platform-Specific Files

### macOS (unix_impl.rs)

| File | Lines | Functions | Public APIs |
|------|-------|-----------|-------------|
${unixStats.map((f) => `| ${f.path.split("/").pop()} | ${f.lines} | ${f.functions} | ${f.publicFns.join(", ") || "-"} |`).join("\n")}

### Windows (windows_impl.rs)

| File | Lines | Functions | Public APIs |
|------|-------|-----------|-------------|
${windowsStats.map((f) => `| ${f.path.split("/").pop()} | ${f.lines} | ${f.functions} | ${f.publicFns.join(", ") || "-"} |`).join("\n")}

## Common Files

| File | Lines |
|------|-------|
${commonStats.map((f) => `| ${f.path.split("/").pop()} | ${f.lines} |`).join("\n")}

## Sync Checklist

- [ ] macOS and Windows platform-specific code are functionally equivalent
- [ ] Platform conditionals (\`#[cfg]\`) are correctly applied
- [ ] Dependencies are available for both platforms
- [ ] Build commands work for both platforms
- [ ] Version numbers are synchronized
`;

  writeFileSync(REPORT_PATH, report, "utf8");
  console.log(`[platform-compare] Report generated: ${REPORT_PATH}`);
  return report;
}

function generateProgressReport() {
  const timestamp = new Date().toISOString().replace(/T/g, " ").slice(0, 19);
  const packageJson = readJson(resolve(ROOT, "package.json"));
  const cargoToml = readFile(resolve(ROOT, "src-tauri/Cargo.toml"));
  const tauriConf = readJson(resolve(ROOT, "src-tauri/tauri.conf.json"));

  const version = packageJson?.version || "unknown";

  let report = `# Development Progress Report

> Generated at: ${timestamp}
> Current Version: ${version}

## Version Synchronization

| File | Version |
|------|---------|
| package.json | ${packageJson?.version || "❌ Missing"} |
| Cargo.toml | ${cargoToml.match(/version\s*=\s*"([^"]+)"/)?.[1] || "❌ Missing"} |
| tauri.conf.json | ${tauriConf?.version || "❌ Missing"} |

## Build Status

| Platform | Build Command | Status |
|----------|--------------|--------|
| macOS | \`npm run tauri:build:mac\` | Manual |
| Windows | \`npm run tauri:build:win\` | Manual |

## Next Steps

1. Run \`node scripts/platform-compare.js\` to update platform diff report
2. Verify all platform-specific features are implemented for both OS
3. Update this progress report before each release
`;

  const progressPath = resolve(__dirname, "../docs/platform-sync/progress-report.md");
  writeFileSync(progressPath, report, "utf8");
  console.log(`[platform-compare] Progress report generated: ${progressPath}`);
}

const command = process.argv[2] || "full";

if (command === "diff") {
  generateDiffReport();
} else if (command === "progress") {
  generateProgressReport();
} else {
  generateDiffReport();
  generateProgressReport();
}
