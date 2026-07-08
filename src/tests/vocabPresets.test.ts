import { beforeEach, describe, expect, it, vi } from "vitest";
import type { VocabPreset, VocabPresetStore } from "../lib/types";

const mocks = vi.hoisted(() => ({
  listFn: vi.fn<() => Promise<VocabPresetStore>>(),
  saveFn: vi.fn<(s: VocabPresetStore) => Promise<void>>(),
}));

vi.mock("../lib/ipc", () => ({ listVocabPresets: mocks.listFn, saveVocabPresets: mocks.saveFn }));

import { DEFAULT_VOCAB_PRESETS, loadVocabPresets, persistVocabPresets } from "../lib/vocabPresets";

const BUILTIN = DEFAULT_VOCAB_PRESETS[0];
const custom: VocabPreset = { id: "user-1", name: "Mine", phrases: ["x", "y"] };

let current: VocabPresetStore;

beforeEach(() => {
  current = { custom: [], overrides: [], disabledBuiltinPresetIds: [] };
  mocks.listFn.mockImplementation(async () => current);
  mocks.saveFn.mockImplementation(async (s) => {
    current = s;
  });
});

describe("vocabPresets load/persist roundtrip", () => {
  it("keeps an unmodified builtin out of overrides", async () => {
    const input: VocabPreset[] = [{ ...BUILTIN }, custom];
    await persistVocabPresets(input);
    expect(current.overrides).toHaveLength(0);
    expect(current.custom).toEqual([custom]);
    expect(await loadVocabPresets()).toEqual(input);
  });

  it("records an overridden builtin", async () => {
    const overridden: VocabPreset = { ...BUILTIN, phrases: [...BUILTIN.phrases, "extra"] };
    const input: VocabPreset[] = [overridden, custom];
    await persistVocabPresets(input);
    expect(current.overrides).toEqual([overridden]);
    expect(await loadVocabPresets()).toEqual(input);
  });

  it("records a disabled builtin when omitted", async () => {
    const input: VocabPreset[] = [custom];
    await persistVocabPresets(input);
    expect(current.disabledBuiltinPresetIds).toEqual([BUILTIN.id]);
    expect(await loadVocabPresets()).toEqual([custom]);
  });
});
