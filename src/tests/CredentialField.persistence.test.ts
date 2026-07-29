import { beforeEach, describe, expect, it, vi } from "vitest";
import { flushPendingCredential } from "../components/modals/settings/components/CredentialField";
import { setCredential } from "../api";

vi.mock("../api", () => ({ setCredential: vi.fn(() => Promise.resolve()), readCredential: vi.fn() }));

describe("credential persistence", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("flushes a pending credential when the field closes", () => {
    flushPendingCredential("asr.model", "whisper-1", true, true);

    expect(setCredential).toHaveBeenCalledWith("asr.model", "whisper-1");
  });

  it("does not overwrite storage before the credential is loaded", () => {
    flushPendingCredential("asr.model", "", false, true);

    expect(setCredential).not.toHaveBeenCalled();
  });
});
