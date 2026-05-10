import { spawnSync } from "node:child_process";
import { resolve } from "node:path";

import { describe, expect, it, vi } from "vitest";

import { parseArgs, runCli } from "../../scripts/press-insert-e2e.js";

describe("press-insert-e2e", () => {
  const scriptPath = resolve("scripts/press-insert-e2e.js");

  it("supports help mode", () => {
    expect(parseArgs(["--help"])).toEqual({
      help: true,
      mode: "all",
      target: "desktop-test-txt",
      pythonCommand: "python",
    });
  });

  it("rejects unknown options", () => {
    expect(() => parseArgs(["--json"])).toThrow("Unknown option: --json");
  });

  it("uses defaults when no options are provided", () => {
    expect(parseArgs([])).toEqual({
      help: false,
      mode: "all",
      target: "desktop-test-txt",
      pythonCommand: "python",
    });
  });

  it("accepts explicit mode, target, and python command options", () => {
    expect(parseArgs(["--mode=quick", "--target=desktop-test-txt", "--python=py"])).toEqual({
      help: false,
      mode: "quick",
      target: "desktop-test-txt",
      pythonCommand: "py",
    });
  });

  it("keeps the direct CLI help and error surfaces stable", () => {
    const helpResult = spawnSync(process.execPath, [scriptPath, "--help"], {
      encoding: "utf8",
      cwd: resolve("."),
    });
    expect(helpResult.status).toBe(0);
    expect(helpResult.stdout).toContain(
      "Usage: npm run e2e:insert:notepad -- [--mode=all|direct|quick|combo] [--python=<command>]",
    );
    expect(helpResult.stdout).toContain("requires a manually started `npm run tauri:dev` session");
    expect(helpResult.stderr).toBe("");

    const errorResult = spawnSync(process.execPath, [scriptPath, "--json"], {
      encoding: "utf8",
      cwd: resolve("."),
    });
    expect(errorResult.status).toBe(1);
    expect(errorResult.stdout).toBe("");
    expect(errorResult.stderr).toContain("[press-insert-e2e] Unknown option: --json");
  });

  it("returns a stable failure when the python helper exits with an error", () => {
    const consoleErrorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    try {
      const exitCode = runCli([], {
        spawnRunner: () => ({
          status: 1,
          stdout: "",
          stderr: "Press Insert window not found",
          error: null,
        }),
      });

      expect(exitCode).toBe(1);
      expect(consoleErrorSpy).toHaveBeenCalledWith(
        "[press-insert-e2e] Press Insert window not found",
      );
    } finally {
      consoleErrorSpy.mockRestore();
    }
  });
});
