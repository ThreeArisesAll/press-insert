/**
 * Tests for safeInvoke utility.
 *
 * Covers:
 * - Success path returns { ok: true, data }
 * - Error path returns { ok: false, error: string }
 * - Error normalization (Error vs string vs non-Error values)
 * - Arguments passthrough
 */

import { asContentId, asLibraryId } from "../types";
import { describe, it, expect, beforeEach, vi } from "vitest";

const mockInvoke = vi.fn();

vi.mock("@tauri-apps/api/core", () => ({ invoke: (...args: unknown[]) => mockInvoke(...args) }));

describe("safeInvoke", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("returns { ok: true, data } on success", async () => {
    mockInvoke.mockResolvedValue("result");
    const { safeInvoke } = await import("../utils/safeInvoke");

    const result = await safeInvoke("some_command");

    expect(result).toEqual({ ok: true, data: "result" });
    expect(mockInvoke).toHaveBeenCalledWith("some_command", undefined);
  });

  it("returns { ok: true, data } with typed return value", async () => {
    const expected = { id: asContentId(1), name: "test" };
    mockInvoke.mockResolvedValue(expected);
    const { safeInvoke } = await import("../utils/safeInvoke");

    const result = await safeInvoke<{ id: number; name: string }>("get_item");

    expect(result).toEqual({ ok: true, data: expected });
  });

  it("returns { ok: false, error } on Error throw", async () => {
    mockInvoke.mockRejectedValue(new Error("command failed"));
    const { safeInvoke } = await import("../utils/safeInvoke");

    const result = await safeInvoke("failing_command");

    expect(result).toEqual({ ok: false, error: "command failed" });
  });

  it("returns { ok: false, error } on string throw", async () => {
    mockInvoke.mockRejectedValue("string error");
    const { safeInvoke } = await import("../utils/safeInvoke");

    const result = await safeInvoke("failing_command");

    expect(result).toEqual({ ok: false, error: "string error" });
  });

  it("returns { ok: false, error } on non-Error object throw", async () => {
    mockInvoke.mockRejectedValue({ code: 500, details: "server error" });
    const { safeInvoke } = await import("../utils/safeInvoke");

    const result = await safeInvoke("failing_command");

    expect(result).toEqual({ ok: false, error: "[object Object]" });
  });

  it("returns { ok: false, error } on number throw", async () => {
    mockInvoke.mockRejectedValue(42);
    const { safeInvoke } = await import("../utils/safeInvoke");

    const result = await safeInvoke("failing_command");

    expect(result).toEqual({ ok: false, error: "42" });
  });

  it("returns { ok: false, error } on null throw", async () => {
    mockInvoke.mockRejectedValue(null);
    const { safeInvoke } = await import("../utils/safeInvoke");

    const result = await safeInvoke("failing_command");

    expect(result).toEqual({ ok: false, error: "null" });
  });

  it("passes args through to invoke", async () => {
    mockInvoke.mockResolvedValue("ok");
    const { safeInvoke } = await import("../utils/safeInvoke");

    const args = { id: asContentId(1), name: "test" };
    await safeInvoke("with_args", args);

    expect(mockInvoke).toHaveBeenCalledWith("with_args", args);
  });

  it("passes empty args object through to invoke", async () => {
    mockInvoke.mockResolvedValue("ok");
    const { safeInvoke } = await import("../utils/safeInvoke");

    await safeInvoke("with_empty_args", {});

    expect(mockInvoke).toHaveBeenCalledWith("with_empty_args", {});
  });
});
