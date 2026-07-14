import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { pathToFileURL } from "node:url";

export const INSERTION_SMOKE_LOG_PREFIXES = [
  "[copy_and_paste_content] Clipboard payload strategy",
  "[copy_and_paste_content] Clipboard readiness not fully confirmed within timeout...",
  "[copy_and_paste_content] Focus not confirmed before paste...",
  "[multi_token_perform_insert] Clipboard payload strategy for part",
  "[multi_token_perform_insert] Clipboard readiness not fully confirmed for part",
  "[multi_token_perform_insert] Focus not confirmed before sequence paste...",
];

// Regex to parse structured stage timing lines emitted by log_stage_timing()
// Example: "[copy_and_paste_content] Stage timing: clipboard_write_ms=42"
const STAGE_TIMING_RE = /^\[([^\]]+)\]\s+Stage timing:\s+(\w+_ms)=(\d+)/;

export function normalizeText(text) {
  return text.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
}

export function extractInsertionSmokeLogEntries(text) {
  return normalizeText(text)
    .split("\n")
    .map((line, index) => {
      const prefix = INSERTION_SMOKE_LOG_PREFIXES.find((candidate) => line.includes(candidate));
      if (!prefix) {
        return null;
      }

      return { lineNumber: index + 1, prefix, line };
    })
    .filter(Boolean);
}

/**
 * Parse structured stage timing lines from insertion logs.
 * Returns an array of { flow, stage, ms } objects.
 */
export function extractStageTimings(text) {
  return normalizeText(text)
    .split("\n")
    .map((line) => {
      const match = STAGE_TIMING_RE.exec(line);
      if (!match) return null;
      return {
        flow: match[1], // e.g. "copy_and_paste_content" or "multi_token_perform_insert"
        stage: match[2], // e.g. "clipboard_write_ms" or "total_ms"
        ms: parseInt(match[3], 10),
      };
    })
    .filter(Boolean);
}

/**
 * Aggregate stage timings into per-flow statistics.
 * Returns a Map keyed by flow name, each value being a Map of stage -> { min, max, avg, count, p95 }.
 */
export function aggregateStageTimings(timings) {
  const byFlow = new Map();

  for (const t of timings) {
    if (!byFlow.has(t.flow)) {
      byFlow.set(t.flow, new Map());
    }
    const stages = byFlow.get(t.flow);
    if (!stages.has(t.stage)) {
      stages.set(t.stage, []);
    }
    stages.get(t.stage).push(t.ms);
  }

  const result = new Map();
  for (const [flow, stages] of byFlow) {
    const flowStats = {};
    for (const [stage, samples] of stages) {
      samples.sort((a, b) => a - b);
      const sum = samples.reduce((a, b) => a + b, 0);
      const p95Idx = Math.floor(samples.length * 0.95);
      flowStats[stage] = {
        min: samples[0],
        max: samples[samples.length - 1],
        avg: Math.round(sum / samples.length),
        p95: samples[Math.min(p95Idx, samples.length - 1)],
        count: samples.length,
      };
    }
    result.set(flow, flowStats);
  }

  return result;
}

/**
 * Compare current aggregated timings against a baseline.
 * Returns an array of regression warnings: { flow, stage, baselineP95, currentP95, regressionPct }.
 * Only reports stages where regressionPct exceeds the threshold.
 */
export function compareAgainstBaseline(current, baseline, regressionThresholdPct = 20) {
  const warnings = [];

  for (const [flow, currentStages] of current) {
    const baselineStages = baseline.get(flow);
    if (!baselineStages) continue;

    for (const [stage, currentStat] of Object.entries(currentStages)) {
      const baselineStat = baselineStages[stage];
      if (!baselineStat || baselineStat.p95 === 0) continue;

      const regressionPct = ((currentStat.p95 - baselineStat.p95) / baselineStat.p95) * 100;
      if (regressionPct > regressionThresholdPct) {
        warnings.push({
          flow,
          stage,
          baselineP95: baselineStat.p95,
          currentP95: currentStat.p95,
          regressionPct: Math.round(regressionPct),
        });
      }
    }
  }

  return warnings;
}

/**
 * Format aggregated timings as a JSON-serializable baseline object.
 */
export function formatBaseline(aggregated) {
  const result = {};
  for (const [flow, stages] of aggregated) {
    result[flow] = stages;
  }
  return result;
}

export function formatExtractionResult(filePath, entries) {
  const resolvedPath = resolve(filePath);
  if (entries.length === 0) {
    return `== ${resolvedPath} ==\n(no matching insertion smoke log lines found)`;
  }

  return [`== ${resolvedPath} ==`, ...entries.map((entry) => `L${entry.lineNumber}: ${entry.line}`)].join("\n");
}

export function formatTimingReport(aggregated) {
  const lines = [];
  for (const [flow, stages] of aggregated) {
    lines.push(`== ${flow} ==`);
    for (const [stage, stat] of Object.entries(stages)) {
      lines.push(`  ${stage}: avg=${stat.avg}ms p95=${stat.p95}ms (n=${stat.count}, range ${stat.min}-${stat.max})`);
    }
  }
  return lines.join("\n");
}

export function formatRegressionReport(warnings) {
  if (warnings.length === 0) {
    return "No performance regressions detected.";
  }
  const lines = ["⚠️  Performance regressions detected:"];
  for (const w of warnings) {
    lines.push(`  ${w.flow}/${w.stage}: ${w.baselineP95}ms → ${w.currentP95}ms (+${w.regressionPct}%)`);
  }
  return lines.join("\n");
}

export function parseArgs(argv) {
  const files = [];
  let afterDoubleDash = false;
  let baselinePath = null;
  let saveBaselinePath = null;

  for (const arg of argv) {
    if (afterDoubleDash) {
      files.push(arg);
      continue;
    }

    if (arg === "--") {
      afterDoubleDash = true;
      continue;
    }

    if (arg === "--help" || arg === "-h") {
      return { help: true, files: [], baselinePath: null, saveBaselinePath: null };
    }

    if (arg.startsWith("--baseline=")) {
      baselinePath = arg.slice("--baseline=".length);
      continue;
    }

    if (arg.startsWith("--save-baseline=")) {
      saveBaselinePath = arg.slice("--save-baseline=".length);
      continue;
    }

    if (arg.startsWith("-")) {
      throw new Error(`Unknown option: ${arg}`);
    }

    files.push(arg);
  }

  if (files.length === 0) {
    throw new Error(
      "Usage: npm run insertion-smoke:extract -- <log-file> [more-log-files...] [--baseline=path] [--save-baseline=path]",
    );
  }

  return { help: false, files, baselinePath, saveBaselinePath };
}

export function runCli(argv = process.argv.slice(2)) {
  const { help, files, baselinePath, saveBaselinePath } = parseArgs(argv);

  if (help) {
    console.log("Usage: npm run insertion-smoke:extract -- <log-file> [more-log-files...]");
    console.log("");
    console.log("Options:");
    console.log("  --baseline=PATH     Compare against a saved baseline JSON file");
    console.log("  --save-baseline=PATH  Save current timing stats as a baseline JSON file");
    console.log("");
    console.log("Filters insertion smoke log lines for clipboard-strategy, focus-confirmation,");
    console.log("and stage timing diagnostics.  Stage timings are automatically parsed and");
    console.log("aggregated.  Use --save-baseline to create a reference, then --baseline to");
    console.log("detect regressions (default threshold: 20% p95 increase).");
    return 0;
  }

  // Read and concatenate all log files
  const allText = files
    .map((filePath) => {
      const resolvedPath = resolve(filePath);
      try {
        return readFileSync(resolvedPath, "utf8");
      } catch (error) {
        if (error && typeof error === "object" && "code" in error && error.code === "ENOENT") {
          throw new Error(`Log file not found: ${resolvedPath}`);
        }
        if (error && typeof error === "object" && "code" in error && error.code === "EISDIR") {
          throw new Error(`Expected a log file, got directory: ${resolvedPath}`);
        }
        throw error;
      }
    })
    .join("\n");

  // Traditional smoke log extraction — per-file
  for (const filePath of files) {
    const resolvedPath = resolve(filePath);
    let contents;
    try {
      contents = readFileSync(resolvedPath, "utf8");
    } catch (error) {
      if (error && typeof error === "object" && "code" in error && error.code === "ENOENT") {
        throw new Error(`Log file not found: ${resolvedPath}`);
      }
      if (error && typeof error === "object" && "code" in error && error.code === "EISDIR") {
        throw new Error(`Expected a log file, got directory: ${resolvedPath}`);
      }
      throw error;
    }
    const entries = extractInsertionSmokeLogEntries(contents);
    console.log(formatExtractionResult(filePath, entries));
  }

  // Stage timing extraction and aggregation
  const timings = extractStageTimings(allText);
  if (timings.length > 0) {
    const aggregated = aggregateStageTimings(timings);
    console.log("");
    console.log(formatTimingReport(aggregated));

    // Save baseline if requested
    if (saveBaselinePath) {
      const baselineData = formatBaseline(aggregated);
      const resolvedSavePath = resolve(saveBaselinePath);
      writeFileSync(resolvedSavePath, JSON.stringify(baselineData, null, 2) + "\n", "utf8");
      console.log(`\nBaseline saved to: ${resolvedSavePath}`);
    }

    // Compare against baseline if provided
    if (baselinePath) {
      const resolvedBaselinePath = resolve(baselinePath);
      if (!existsSync(resolvedBaselinePath)) {
        console.error(`\nBaseline file not found: ${resolvedBaselinePath}`);
        return 1;
      }

      let baselineData;
      try {
        baselineData = JSON.parse(readFileSync(resolvedBaselinePath, "utf8"));
      } catch {
        console.error(`\nFailed to parse baseline file: ${resolvedBaselinePath}`);
        return 1;
      }

      // Convert baseline object back to Map format for comparison
      const baselineMap = new Map();
      for (const [flow, stages] of Object.entries(baselineData)) {
        baselineMap.set(flow, stages);
      }

      const warnings = compareAgainstBaseline(aggregated, baselineMap);
      console.log("");
      console.log(formatRegressionReport(warnings));

      if (warnings.length > 0) {
        return 1; // Exit with error code if regressions found
      }
    }
  }

  return 0;
}

const entryFileUrl = process.argv[1] ? pathToFileURL(resolve(process.argv[1])).href : null;
if (entryFileUrl && import.meta.url === entryFileUrl) {
  try {
    process.exitCode = runCli();
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`[insertion-smoke:extract] ${message}`);
    process.exitCode = 1;
  }
}
