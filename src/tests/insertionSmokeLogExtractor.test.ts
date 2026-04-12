import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { describe, expect, it, vi } from "vitest";

import {
  extractInsertionSmokeLogEntries,
  formatExtractionResult,
  normalizeText,
  parseArgs,
  runCli,
} from "../../scripts/extract-insertion-smoke-logs.js";

describe("extract-insertion-smoke-logs", () => {
  const scriptPath = resolve("scripts/extract-insertion-smoke-logs.js");

  it("extracts only the insertion smoke log lines with line numbers", () => {
    const entries = extractInsertionSmokeLogEntries([
      "[bootstrap] ready",
      "[copy_and_paste_content] Clipboard payload strategy: text clipboard",
      "[copy_and_paste_content] Focus not confirmed before paste... best effort",
      "[other] ignored",
      "[combo_perform_insert] Clipboard readiness not fully confirmed for part 2",
    ].join("\n"));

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
        ].join("\r\n"),
      ),
    ).toBe(
      [
        "[bootstrap] ready",
        "[copy_and_paste_content] Clipboard payload strategy: text clipboard",
        "[combo_perform_insert] Focus not confirmed before sequence paste... best effort",
      ].join("\n"),
    );

    const entries = extractInsertionSmokeLogEntries(
      [
        "[bootstrap] ready",
        "[copy_and_paste_content] Clipboard payload strategy: text clipboard",
        "[combo_perform_insert] Focus not confirmed before sequence paste... best effort",
      ].join("\r"),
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
    expect(output).toContain("L12: [copy_and_paste_content] Clipboard payload strategy: image clipboard");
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
      "utf8",
    );
    writeFileSync(emptyLogPath, "[bootstrap] ready\n", "utf8");

    const consoleLogSpy = vi.spyOn(console, "log").mockImplementation(() => { });

    try {
      expect(runCli([matchedLogPath, emptyLogPath])).toBe(0);
      expect(consoleLogSpy).toHaveBeenCalledTimes(1);

      const output = consoleLogSpy.mock.calls[0][0];
      expect(output).toContain(`== ${resolve(matchedLogPath)} ==`);
      expect(output).toContain(
        "L2: [copy_and_paste_content] Clipboard payload strategy: text clipboard",
      );
      expect(output).toContain(
        `\n\n== ${resolve(emptyLogPath)} ==\n(no matching insertion smoke log lines found)`,
      );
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
      "Usage: npm run insertion-smoke:extract -- <log-file> [more-log-files...]",
    );
    expect(helpResult.stdout).toContain(
      "Filters insertion smoke log lines for clipboard-strategy and focus-confirmation diagnostics.",
    );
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
      "Usage: npm run insertion-smoke:extract -- <log-file> [more-log-files...]",
    );
  });

  it("accepts a direct CLI double-dash file separator", () => {
    const tempDir = mkdtempSync(join(tmpdir(), "insertion-smoke-"));
    const logPath = join(tempDir, "separator.log");

    writeFileSync(
      logPath,
      "[copy_and_paste_content] Clipboard payload strategy: text clipboard\n",
      "utf8",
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
        "L1: [copy_and_paste_content] Clipboard payload strategy: text clipboard",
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
        "[insertion-smoke:extract] Expected a log file, got directory:",
      );
      expect(errorResult.stderr).toContain(resolve(logsDirPath));
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it("requires at least one log file path", () => {
    expect(() => parseArgs([])).toThrow(
      "Usage: npm run insertion-smoke:extract -- <log-file> [more-log-files...]",
    );
  });

  it("rejects unknown options", () => {
    expect(() => parseArgs(["--json"])).toThrow("Unknown option: --json");
  });

  it("supports help mode", () => {
    expect(parseArgs(["--help"])).toEqual({
      help: true,
      files: [],
    });
  });

  it("accepts a standalone double-dash before file paths", () => {
    expect(parseArgs(["--", "path/to/tauri.log"])).toEqual({
      help: false,
      files: ["path/to/tauri.log"],
    });
  });
});
