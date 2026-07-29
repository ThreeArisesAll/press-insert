import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  flushPendingCredential,
  type CredentialSaveQueue,
} from "../components/modals/settings/components/CredentialField";
import { setCredential } from "../api";

vi.mock("../api", () => ({ setCredential: vi.fn(() => Promise.resolve()), readCredential: vi.fn() }));

describe("credential persistence", () => {
  let queue: CredentialSaveQueue;

  beforeEach(() => {
    vi.clearAllMocks();
    queue = { current: Promise.resolve() };
  });

  it("flushes a pending credential when the field closes", () => {
    flushPendingCredential(queue, "asr.model", "whisper-1", "whisper", true, true);

    return expect(queue.current)
      .resolves.toBeUndefined()
      .then(() => {
        expect(setCredential).toHaveBeenCalledWith("asr.model", "whisper-1", "whisper");
      });
  });

  it("does not overwrite storage before the credential is loaded", () => {
    flushPendingCredential(queue, "asr.model", "", "whisper", false, true);

    expect(setCredential).not.toHaveBeenCalled();
  });

  it("keeps the newest value when an older save completes later", async () => {
    let finishOlderSave!: () => void;
    let persisted = "";
    vi.mocked(setCredential)
      .mockImplementationOnce(
        () =>
          new Promise<void>((resolve) => {
            finishOlderSave = () => {
              persisted = "older";
              resolve();
            };
          }),
      )
      .mockImplementationOnce(async () => {
        persisted = "newest";
      });

    flushPendingCredential(queue, "asr.model", "older", "whisper", true, true);
    flushPendingCredential(queue, "asr.model", "newest", "whisper", true, true);
    await vi.waitFor(() => expect(setCredential).toHaveBeenCalledTimes(1));
    finishOlderSave();
    await queue.current;

    expect(persisted).toBe("newest");
  });
});
