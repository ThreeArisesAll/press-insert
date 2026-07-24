import defaultPresetsJson from "../constants/vocab-presets.json";
import { listVocabPresets, saveVocabPresets } from "../api";
import type { VocabPreset, VocabPresetStore } from "./types";

export const DEFAULT_VOCAB_PRESETS: VocabPreset[] = defaultPresetsJson as VocabPreset[];

// ponytail: no null/missing guards — VocabPresetStore is serde-deserialized on the
// Rust side (#[serde(default)] + Default); the frontend gets a fully-typed store or a thrown error.
export async function loadVocabPresets(): Promise<VocabPreset[]> {
  const store = await listVocabPresets();
  const builtin = new Map(DEFAULT_VOCAB_PRESETS.map((p) => [p.id, p] as const));
  for (const id of store.disabledBuiltinPresetIds) builtin.delete(id);
  for (const preset of store.overrides) {
    if (builtin.has(preset.id)) builtin.set(preset.id, preset);
  }
  return [...builtin.values(), ...store.custom];
}

export async function persistVocabPresets(presets: VocabPreset[]) {
  const builtinMap = new Map(DEFAULT_VOCAB_PRESETS.map((p) => [p.id, p] as const));
  const store: VocabPresetStore = { custom: [], overrides: [], disabledBuiltinPresetIds: [] };
  const seenBuiltin = new Set<string>();
  for (const preset of presets) {
    const base = builtinMap.get(preset.id);
    if (!base) {
      store.custom.push(preset);
      continue;
    }
    seenBuiltin.add(preset.id);
    if (JSON.stringify(base) !== JSON.stringify(preset)) store.overrides.push(preset);
  }
  for (const id of builtinMap.keys()) {
    if (!seenBuiltin.has(id)) store.disabledBuiltinPresetIds.push(id);
  }
  await saveVocabPresets(store);
}
