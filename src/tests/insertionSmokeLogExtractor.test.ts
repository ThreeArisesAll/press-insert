import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync, existsSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { describe, expect, it, vi } from "vitest";

import {
  extractInsertionSmokeLogEntries,
  extractStageTimings,
  aggregateStageTimings,
  compareAgainstBaseline,
  formatBaseline,
  formatExtractionResult,
  formatTimingReport,
  formatRegressionReport,
  normalizeText,
  parseArgs,
  runCli,
} from "../../scripts/extract-insertion-smoke-logs.js";

describe("extract-insertion-smoke-logs", () => {
  const scriptPath = resolve("scripts/extract-insertion-smoke-logs.js");

  it("extracts only the insertion smoke log lines with line numbers", () => {
    const entries = extractInsertionSmokeLogEntries(
      [
        "[bootstrap] ready",
        "[copy_and_paste_content] Clipboard payload strategy: text clipboard",
        "[copy_and_paste_content] Focus not confirmed before paste... best effort",
        "[other] ignored",
        "[combo_perform_insert] Clipboard readiness not fully confirmed for part 2",
      ].join("\n")
    );

    expect(entries).toEqual([
      {
        lineNumber: 2,
        prefix: "[copy_and_paste_content] Clipboard payload strategy",
        line: "[copy_and_paste_content] Clipboard payload strategy: text clipboard",
      },
      {
        lineNumber: 3,
        prefix: "[copy_and_paste_content] Focus not confirmed before paste...",
        line: "[copy_and_paste_content] Focus not confirmed before paste... best effort",
      },
      {
        lineNumber: 5,
        prefix: "[combo_perform_insert] Clipboard readiness not fully confirmed for part",
        line: "[combo_perform_insert] Clipboard readiness not fully confirmed for part 2",
      },
    ]);
  });

  it("normalizes CRLF and CR line endings before extracting smoke log lines", () => {
    expect(
      normalizeText(
        [
          "[bootstrap] ready",
          "[copy_and_paste_content] Clipboard payload strategy: text clipboard",
          "[combo_perform_insert] Focus not confirmed before sequence paste... best effort",
        ].join("\r\n")
      )
    ).toBe(
      [
        "[bootstrap] ready",
        "[copy_and_paste_content] Clipboard payload strategy: text clipboard",
        "[combo_perform_insert] Focus not confirmed before sequence paste... best effort",
      ].join("\n")
    );

    const entries = extractInsertionSmokeLogEntries(
      [
        "[bootstrap] ready",
        "[copy_and_paste_content] Clipboard payload strategy: text clipboard",
        "[combo_perform_insert] Focus not confirmed before sequence paste... best effort",
      ].join("\r")
    );

    expect(entries).toEqual([
      {
        lineNumber: 2,
        prefix: "[copy_and_paste_content] Clipboard payload strategy",
        line: "[copy_and_paste_content] Clipboard payload strategy: text clipboard",
      },
      {
        lineNumber: 3,
        prefix: "[combo_perform_insert] Focus not confirmed before sequence paste...",
        line: "[combo_perform_insert] Focus not confirmed before sequence paste... best effort",
      },
    ]);
  });

  it("formats extracted lines for smoke-note copyback", () => {
    const output = formatExtractionResult("logs/insert.log", [
      {
        lineNumber: 12,
        prefix: "[copy_and_paste_content] Clipboard payload strategy",
        line: "[copy_and_paste_content] Clipboard payload strategy: image clipboard",
      },
    ]);

    expect(output).toContain("insert.log");
    expect(output).toContain(
      "L12: [copy_and_paste_content] Clipboard payload strategy: image clipboard"
    );
  });

  it("keeps multi-file CLI output stable when some logs have no matches", () => {
    const tempDir = mkdtempSync(join(tmpdir(), "insertion-smoke-"));
    const matchedLogPath = join(tempDir, "matched.log");
    const emptyLogPath = join(tempDir, "empty.log");

    writeFileSync(
      matchedLogPath,
      [
        "[bootstrap] ready",
        "[copy_and_paste_content] Clipboard payload strategy: text clipboard",
      ].join("\n"),
      "utf8"
    );
    writeFileSync(emptyLogPath, "[bootstrap] ready\n", "utf8");

    const consoleLogSpy = vi.spyOn(console, "log").mockImplementation(() => {});

    try {
      expect(runCli([matchedLogPath, emptyLogPath])).toBe(0);

      // Combine all console.log outputs for assertion
      const output = consoleLogSpy.mock.calls.map((call) => String(call[0])).join("\n");
      expect(output).toContain(`== ${resolve(matchedLogPath)} ==`);
      expect(output).toContain(
        "L2: [copy_and_paste_content] Clipboard payload strategy: text clipboard"
      );
      expect(output).toContain(`== ${resolve(emptyLogPath)} ==`);
      expect(output).toContain("(no matching insertion smoke log lines found)");
    } finally {
      consoleLogSpy.mockRestore();
      rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it("keeps the direct CLI help and error surfaces stable", () => {
    const helpResult = spawnSync(process.execPath, [scriptPath, "--help"], {
      encoding: "utf8",
      cwd: resolve("."),
    });
    expect(helpResult.status).toBe(0);
    expect(helpResult.stdout).toContain(
      "Usage: npm run insertion-smoke:extract -- <log-file> [more-log-files...]"
    );
    expect(helpResult.stdout).toContain("stage timing diagnostics");
    expect(helpResult.stderr).toBe("");

    const errorResult = spawnSync(process.execPath, [scriptPath, "--json"], {
      encoding: "utf8",
      cwd: resolve("."),
    });
    expect(errorResult.status).toBe(1);
    expect(errorResult.stdout).toBe("");
    expect(errorResult.stderr).toContain("[insertion-smoke:extract] Unknown option: --json");
  });

  it("keeps the direct CLI missing-argument surface stable", () => {
    const errorResult = spawnSync(process.execPath, [scriptPath], {
      encoding: "utf8",
      cwd: resolve("."),
    });

    expect(errorResult.status).toBe(1);
    expect(errorResult.stdout).toBe("");
    expect(errorResult.stderr).toContain("[insertion-smoke:extract]");
    expect(errorResult.stderr).toContain(
      "Usage: npm run insertion-smoke:extract -- <log-file> [more-log-files...]"
    );
  });

  it("accepts a direct CLI double-dash file separator", () => {
    const tempDir = mkdtempSync(join(tmpdir(), "insertion-smoke-"));
    const logPath = join(tempDir, "separator.log");

    writeFileSync(
      logPath,
      "[copy_and_paste_content] Clipboard payload strategy: text clipboard\n",
      "utf8"
    );

    try {
      const result = spawnSync(process.execPath, [scriptPath, "--", logPath], {
        encoding: "utf8",
        cwd: resolve("."),
      });

      expect(result.status).toBe(0);
      expect(result.stderr).toBe("");
      expect(result.stdout).toContain(`== ${resolve(logPath)} ==`);
      expect(result.stdout).toContain(
        "L1: [copy_and_paste_content] Clipboard payload strategy: text clipboard"
      );
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it("reports a stable missing-file error for the direct CLI", () => {
    const missingLogPath = resolve("logs/does-not-exist.log");
    const errorResult = spawnSync(process.execPath, [scriptPath, missingLogPath], {
      encoding: "utf8",
      cwd: resolve("."),
    });

    expect(errorResult.status).toBe(1);
    expect(errorResult.stdout).toBe("");
    expect(errorResult.stderr).toContain("[insertion-smoke:extract] Log file not found:");
    expect(errorResult.stderr).toContain(missingLogPath);
  });

  it("reports a stable directory-path error for the direct CLI", () => {
    const tempDir = mkdtempSync(join(tmpdir(), "insertion-smoke-"));
    const logsDirPath = join(tempDir, "logs");
    mkdirSync(logsDirPath);

    try {
      const errorResult = spawnSync(process.execPath, [scriptPath, logsDirPath], {
        encoding: "utf8",
        cwd: resolve("."),
      });

      expect(errorResult.status).toBe(1);
      expect(errorResult.stdout).toBe("");
      expect(errorResult.stderr).toContain(
        "[insertion-smoke:extract] Expected a log file, got directory:"
      );
      expect(errorResult.stderr).toContain(resolve(logsDirPath));
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it("requires at least one log file path", () => {
    expect(() => parseArgs([])).toThrow(
      "Usage: npm run insertion-smoke:extract -- <log-file> [more-log-files...]"
    );
  });

  it("rejects unknown options", () => {
    expect(() => parseArgs(["--json"])).toThrow("Unknown option: --json");
  });

  it("supports help mode", () => {
    expect(parseArgs(["--help"])).toEqual({
      help: true,
      files: [],
      baselinePath: null,
      saveBaselinePath: null,
    });
  });

  it("accepts a standalone double-dash before file paths", () => {
    expect(parseArgs(["--", "path/to/tauri.log"])).toEqual({
      help: false,
      files: ["path/to/tauri.log"],
      baselinePath: null,
      saveBaselinePath: null,
    });
  });

  it("parses --baseline and --save-baseline options", () => {
    expect(parseArgs(["--baseline=baseline.json", "log.txt"])).toEqual({
      help: false,
      files: ["log.txt"],
      baselinePath: "baseline.json",
      saveBaselinePath: null,
    });
    expect(parseArgs(["--save-baseline=out.json", "log.txt"])).toEqual({
      help: false,
      files: ["log.txt"],
      baselinePath: null,
      saveBaselinePath: "out.json",
    });
  });
});

// ---------------------------------------------------------------------------
// Stage timing extraction and baseline comparison
// ---------------------------------------------------------------------------

describe("stage timing extraction", () => {
  it("extracts structured stage timing lines", () => {
    const log = [
      "[bootstrap] ready",
      "[copy_and_paste_content] Stage timing: clipboard_write_ms=42",
      "[copy_and_paste_content] Stage timing: clipboard_ready_wait_ms=85",
      "[copy_and_paste_content] Stage timing: total_ms=342",
      "[combo_perform_insert] Stage timing: paste_dispatch_ms=12",
    ].join("\n");

    const timings = extractStageTimings(log);
    expect(timings).toEqual([
      { flow: "copy_and_paste_content", stage: "clipboard_write_ms", ms: 42 },
      { flow: "copy_and_paste_content", stage: "clipboard_ready_wait_ms", ms: 85 },
      { flow: "copy_and_paste_content", stage: "total_ms", ms: 342 },
      { flow: "combo_perform_insert", stage: "paste_dispatch_ms", ms: 12 },
    ]);
  });

  it("ignores lines that do not match the stage timing format", () => {
    const log = [
      "[copy_and_paste_content] Clipboard payload strategy: text clipboard",
      "[copy_and_paste_content] Focus not confirmed before paste... best effort",
    ].join("\n");

    expect(extractStageTimings(log)).toEqual([]);
  });
});

describe("stage timing aggregation", () => {
  it("aggregates multiple samples into stats", () => {
    const timings = [
      { flow: "copy_and_paste_content", stage: "total_ms", ms: 300 },
      { flow: "copy_and_paste_content", stage: "total_ms", ms: 320 },
      { flow: "copy_and_paste_content", stage: "total_ms", ms: 350 },
      { flow: "copy_and_paste_content", stage: "total_ms", ms: 400 },
    ];

    const aggregated = aggregateStageTimings(timings);
    const stats = aggregated.get("copy_and_paste_content")?.total_ms;

    expect(stats).toBeDefined();
    expect(stats!.min).toBe(300);
    expect(stats!.max).toBe(400);
    expect(stats!.avg).toBe(343);
    expect(stats!.count).toBe(4);
    expect(stats!.p95).toBe(400);
  });

  it("separates stages by flow", () => {
    const timings = [
      { flow: "copy_and_paste_content", stage: "total_ms", ms: 300 },
      { flow: "combo_perform_insert", stage: "total_ms", ms: 800 },
    ];

    const aggregated = aggregateStageTimings(timings);
    expect(aggregated.get("copy_and_paste_content")!.total_ms.avg).toBe(300);
    expect(aggregated.get("combo_perform_insert")!.total_ms.avg).toBe(800);
  });
});

describe("baseline comparison", () => {
  it("detects regressions above the threshold", () => {
    const baseline = new Map([
      [
        "copy_and_paste_content",
        {
          total_ms: { min: 200, max: 350, avg: 280, p95: 350, count: 10 },
        },
      ],
    ]);

    const current = new Map([
      [
        "copy_and_paste_content",
        {
          total_ms: { min: 250, max: 500, avg: 380, p95: 500, count: 10 },
        },
      ],
    ]);

    // 350 → 500 is +42.8%, above 20% threshold
    const warnings = compareAgainstBaseline(current, baseline, 20);
    expect(warnings).toHaveLength(1);
    expect(warnings[0].stage).toBe("total_ms");
    expect(warnings[0].regressionPct).toBeGreaterThan(20);
  });

  it("does not flag improvements as regressions", () => {
    const baseline = new Map([
      [
        "copy_and_paste_content",
        {
          total_ms: { min: 200, max: 400, avg: 300, p95: 400, count: 10 },
        },
      ],
    ]);

    const current = new Map([
      [
        "copy_and_paste_content",
        {
          total_ms: { min: 150, max: 300, avg: 250, p95: 300, count: 10 },
        },
      ],
    ]);

    const warnings = compareAgainstBaseline(current, baseline, 20);
    expect(warnings).toHaveLength(0);
  });

  it("handles missing flows in baseline gracefully", () => {
    const baseline = new Map();
    const current = new Map([
      [
        "new_flow",
        {
          total_ms: { min: 100, max: 500, avg: 300, p95: 500, count: 5 },
        },
      ],
    ]);

    const warnings = compareAgainstBaseline(current, baseline, 20);
    expect(warnings).toHaveLength(0);
  });
});

describe("baseline formatting", () => {
  it("formats aggregated timings as JSON-serializable", () => {
    const aggregated = new Map([
      [
        "copy_and_paste_content",
        {
          total_ms: { min: 200, max: 400, avg: 300, p95: 400, count: 10 },
        },
      ],
    ]);

    const result = formatBaseline(aggregated);
    expect(result).toEqual({
      copy_and_paste_content: {
        total_ms: { min: 200, max: 400, avg: 300, p95: 400, count: 10 },
      },
    });

    // Should be JSON-serializable
    expect(() => JSON.stringify(result)).not.toThrow();
  });
});

describe("timing report formatting", () => {
  it("produces a human-readable timing report", () => {
    const aggregated = new Map([
      [
        "copy_and_paste_content",
        {
          total_ms: { min: 200, max: 400, avg: 300, p95: 350, count: 10 },
          clipboard_write_ms: { min: 10, max: 50, avg: 30, p95: 45, count: 10 },
        },
      ],
    ]);

    const report = formatTimingReport(aggregated);
    expect(report).toContain("copy_and_paste_content");
    expect(report).toContain("total_ms: avg=300ms p95=350ms");
    expect(report).toContain("clipboard_write_ms: avg=30ms p95=45ms");
  });
});

describe("regression report formatting", () => {
  it("reports no regressions when there are none", () => {
    expect(formatRegressionReport([])).toBe("No performance regressions detected.");
  });

  it("lists regressions with percentages", () => {
    const warnings = [
      {
        flow: "copy_and_paste_content",
        stage: "total_ms",
        baselineP95: 350,
        currentP95: 500,
        regressionPct: 43,
      },
    ];
    const report = formatRegressionReport(warnings);
    expect(report).toContain("Performance regressions detected");
    expect(report).toContain("copy_and_paste_content/total_ms");
    expect(report).toContain("350ms → 500ms");
    expect(report).toContain("+43%");
  });
});

describe("CLI baseline integration", () => {
  it("saves and compares against a baseline", () => {
    const tempDir = mkdtempSync(join(tmpdir(), "insertion-smoke-"));
    const logPath = join(tempDir, "test.log");
    const baselinePath = join(tempDir, "baseline.json");

    writeFileSync(
      logPath,
      [
        "[copy_and_paste_content] Stage timing: clipboard_write_ms=42",
        "[copy_and_paste_content] Stage timing: total_ms=300",
        "[copy_and_paste_content] Stage timing: clipboard_write_ms=55",
        "[copy_and_paste_content] Stage timing: total_ms=350",
      ].join("\n"),
      "utf8"
    );

    const consoleLogSpy = vi.spyOn(console, "log").mockImplementation(() => {});
    const consoleErrorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    try {
      // Save baseline
      expect(runCli(["--save-baseline=" + baselinePath, logPath])).toBe(0);
      expect(existsSync(baselinePath)).toBe(true);

      const savedBaseline = JSON.parse(readFileSync(baselinePath, "utf8"));
      expect(savedBaseline.copy_and_paste_content).toBeDefined();
      expect(savedBaseline.copy_and_paste_content.total_ms.p95).toBe(350);

      // Compare against the same baseline (no regression)
      expect(runCli(["--baseline=" + baselinePath, logPath])).toBe(0);
    } finally {
      consoleLogSpy.mockRestore();
      consoleErrorSpy.mockRestore();
      rmSync(tempDir, { recursive: true, force: true });
    }
  });
});
