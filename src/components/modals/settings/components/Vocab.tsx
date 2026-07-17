import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  addCorrectionRule,
  addVocab,
  isTauri,
  listCorrectionRules,
  listVocab,
  removeCorrectionRule,
  removeVocab,
  setCorrectionRuleEnabled,
  setVocabEnabled,
} from "../../../../lib/ipc";
import type { CorrectionRule, DictionaryEntry, VocabPreset } from "../../../../lib/types";
import { DEFAULT_VOCAB_PRESETS, loadVocabPresets, persistVocabPresets } from "../../../../lib/vocabPresets";
import { Btn, Card } from "./shared";
import { EVENT_VOCAB_UPDATED } from "../../../../constants/tauriEvents";

const NEW_PRESET_DRAFT_ID = "__new__";
const NUM_TOKEN = "{num}";
const errMessage = (e: unknown) => (e instanceof Error ? e.message : String(e));

function isSupportedCorrectionRule(pattern: string, replacement: string) {
  if (!pattern) return false;
  const tokenCount = pattern.split(NUM_TOKEN).length - 1;
  if (tokenCount > 1) return false;
  if (replacement.includes(NUM_TOKEN) && tokenCount === 0) return false;
  if (tokenCount === 1) {
    const [prefix, suffix] = pattern.split(NUM_TOKEN);
    return Boolean(prefix || suffix);
  }
  return true;
}

export function Vocab() {
  const { t } = useTranslation();
  const [entries, setEntries] = useState<DictionaryEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const inputRef = useRef<HTMLInputElement>(null);

  const [error, setError] = useState<string | null>(null);
  const [presets, setPresets] = useState<VocabPreset[]>(DEFAULT_VOCAB_PRESETS);
  const [editingPresetId, setEditingPresetId] = useState<string | null>(null);
  const [presetNameDraft, setPresetNameDraft] = useState("");
  const [presetPhrasesDraft, setPresetPhrasesDraft] = useState("");
  const [correctionRules, setCorrectionRules] = useState<CorrectionRule[]>([]);
  const [rulePatternDraft, setRulePatternDraft] = useState("");
  const [ruleReplacementDraft, setRuleReplacementDraft] = useState("");

  const refresh = async () => {
    try {
      setError(null);
      const data = await listVocab();
      setEntries(data);
    } catch (e) {
      setError(errMessage(e));
    } finally {
      setLoading(false);
    }
  };

  const refreshCorrectionRules = async () => {
    try {
      const data = await listCorrectionRules();
      setCorrectionRules(data);
    } catch (e) {
      setError(errMessage(e));
    }
  };

  const refreshAll = () => {
    void refresh();
    void refreshCorrectionRules();
  };

  useEffect(() => {
    refreshAll();
    void loadVocabPresets()
      .then(setPresets)
      .catch((err) => setError(errMessage(err)));
    if (!isTauri) return;
    let unlisten: (() => void) | undefined;
    let cancelled = false;
    (async () => {
      const { listen } = await import("@tauri-apps/api/event");
      const handle = await listen(EVENT_VOCAB_UPDATED, () => {
        void refresh();
      });
      if (cancelled) handle();
      else unlisten = handle;
    })();
    return () => {
      cancelled = true;
      if (unlisten) unlisten();
    };
  }, []);

  const onAdd = async () => {
    const phrase = inputRef.current?.value.trim();
    if (!phrase) return;
    try {
      const entry = await addVocab(phrase);
      if (inputRef.current) inputRef.current.value = "";
      setEntries((prev) => [entry, ...prev]);
    } catch (err) {
      setError(errMessage(err));
    }
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter") {
      e.preventDefault();
      void onAdd();
    }
  };

  const onAddCorrectionRule = async () => {
    const pattern = rulePatternDraft.trim();
    if (!pattern) return;
    const replacement = ruleReplacementDraft.trim();
    if (!isSupportedCorrectionRule(pattern, replacement)) {
      setError(t("vocab.corrections.invalid"));
      return;
    }
    try {
      const rule = await addCorrectionRule(pattern, replacement);
      setCorrectionRules((prev) => [rule, ...prev]);
      setRulePatternDraft("");
      setRuleReplacementDraft("");
    } catch (err) {
      setError(errMessage(err));
    }
  };

  const onRemoveCorrectionRule = async (id: string) => {
    try {
      await removeCorrectionRule(id);
      setCorrectionRules((prev) => prev.filter((r) => r.id !== id));
    } catch (err) {
      setError(errMessage(err));
    }
  };

  const onToggleCorrectionRule = async (rule: CorrectionRule) => {
    const next = !rule.enabled;
    setCorrectionRules((prev) => prev.map((r) => (r.id === rule.id ? { ...r, enabled: next } : r)));
    try {
      await setCorrectionRuleEnabled(rule.id, next);
    } catch (err) {
      setCorrectionRules((prev) => prev.map((r) => (r.id === rule.id ? { ...r, enabled: rule.enabled } : r)));
      setError(errMessage(err));
    }
  };

  const onRemove = async (id: string) => {
    try {
      await removeVocab(id);
      setEntries((prev) => prev.filter((e) => e.id !== id));
    } catch (err) {
      setError(errMessage(err));
    }
  };

  const onClearAll = async () => {
    try {
      await Promise.all(entries.map((e) => removeVocab(e.id)));
      setEntries([]);
    } catch (err) {
      setError(errMessage(err));
      refresh();
    }
  };

  const onToggle = async (entry: DictionaryEntry) => {
    const next = !entry.enabled;
    setEntries((prev) => prev.map((e) => (e.id === entry.id ? { ...e, enabled: next } : e)));
    try {
      await setVocabEnabled(entry.id, next);
    } catch (err) {
      setEntries((prev) => prev.map((e) => (e.id === entry.id ? { ...e, enabled: entry.enabled } : e)));
      setError(errMessage(err));
    }
  };

  const startEditPreset = (preset: VocabPreset) => {
    setEditingPresetId(preset.id);
    setPresetNameDraft(preset.name);
    setPresetPhrasesDraft(preset.phrases.join(", "));
  };

  const savePreset = async () => {
    if (!editingPresetId) return;
    const name = presetNameDraft.trim();
    if (!name) return;
    const phrases = [
      ...new Set(
        presetPhrasesDraft
          .split(/[,\n]/)
          .map((s) => s.trim())
          .filter(Boolean),
      ),
    ];
    const next =
      editingPresetId === NEW_PRESET_DRAFT_ID ?
        [...presets, { id: `user-${Date.now()}`, name, phrases }]
      : presets.map((p) => (p.id === editingPresetId ? { ...p, name, phrases } : p));
    try {
      await persistVocabPresets(next);
      setPresets(next);
      setEditingPresetId(null);
    } catch (err) {
      setError(errMessage(err));
    }
  };

  const createPreset = () => {
    setEditingPresetId(NEW_PRESET_DRAFT_ID);
    setPresetNameDraft(t("vocab.presets.newPreset"));
    setPresetPhrasesDraft("");
  };

  const applyPreset = async (preset: VocabPreset) => {
    const byPhrase = new Map<string, DictionaryEntry[]>();
    for (const entry of entries) {
      const key = entry.phrase.trim().toLowerCase();
      if (!byPhrase.has(key)) byPhrase.set(key, []);
      byPhrase.get(key)?.push(entry);
    }
    let failures = 0;
    const seen = new Set<string>();
    for (const phrase of preset.phrases) {
      const key = phrase.trim().toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      const existing = byPhrase.get(key) || [];
      if (existing.length === 0) {
        try {
          await addVocab(phrase);
        } catch {
          failures += 1;
        }
        continue;
      }
      for (const item of existing) {
        if (!item.enabled) {
          try {
            await setVocabEnabled(item.id, true);
          } catch {
            failures += 1;
          }
        }
      }
    }
    await refresh();
    if (failures > 0) {
      setError(`Failed to add some entries (${failures})`);
    }
  };

  return (
    <Card padding={0} className="!bg-background">
      <section className="border-b border-border/20 p-4">
        <div className="grid grid-cols-[1fr_auto] gap-2">
          <div>
            <div className="text-xs text-foreground">{t("vocab.presets.title")}</div>
            <div className="flex gap-2 items-center flex-wrap mt-2">
              {presets.map((p) => (
                <span
                  key={p.id}
                  className="inline-flex items-center gap-1 border border-border/20 rounded-full px-2 py-1 text-xs text-foreground bg-transparent transition-colors duration-200 hover:bg-primary"
                >
                  <button
                    onClick={() => void applyPreset(p)}
                    className="bg-transparent border-0 p-0 text-xs text-foreground"
                  >
                    {p.name}
                  </button>
                  <button
                    onClick={() => startEditPreset(p)}
                    title={t("vocab.presets.edit")}
                    className="p-0 border-0 bg-transparent text-[10px] text-foreground hover:text-primary transition-colors duration-200"
                  >
                    ✎
                  </button>
                </span>
              ))}
            </div>
          </div>
          <div className="flex gap-2 items-start">
            <Btn size="sm" variant="ghost" onClick={createPreset}>
              {t("vocab.presets.create")}
            </Btn>
          </div>
        </div>
        {editingPresetId && (
          <div className="mt-2 grid gap-2">
            <input
              value={presetNameDraft}
              onChange={(e) => setPresetNameDraft(e.target.value)}
              placeholder={t("vocab.presets.namePlaceholder")}
              className="px-3 py-2 rounded-sm bg-surface-variant text-xs text-foreground placeholder:text-foreground-variant perfect-flat"
            />
            <textarea
              value={presetPhrasesDraft}
              onChange={(e) => setPresetPhrasesDraft(e.target.value)}
              placeholder={t("vocab.presets.wordsPlaceholder")}
              rows={6}
              className="px-3 py-2 rounded-sm bg-surface-variant text-xs text-foreground placeholder:text-foreground-variant perfect-flat"
            />
            <div className="flex gap-2">
              <Btn size="sm" variant="primary" onClick={() => void savePreset()}>
                {t("vocab.presets.save")}
              </Btn>
              <Btn size="sm" variant="ghost" onClick={() => setEditingPresetId(null)}>
                {t("common.cancel")}
              </Btn>
            </div>
          </div>
        )}
      </section>
      <section className="border-b border-border/20 p-4">
        <div className="mb-2 text-xs text-foreground">{t("vocab.corrections.title")}</div>
        <div className="grid gap-2">
          <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)_auto] gap-2 items-center">
            <input
              value={rulePatternDraft}
              onChange={(e) => setRulePatternDraft(e.target.value)}
              placeholder={t("vocab.corrections.patternPlaceholder")}
              className="px-3 py-2 rounded-sm bg-surface-variant text-xs text-foreground placeholder:text-foreground-variant perfect-flat"
            />
            <span className="text-foreground text-xs">→</span>
            <input
              value={ruleReplacementDraft}
              onChange={(e) => setRuleReplacementDraft(e.target.value)}
              placeholder={t("vocab.corrections.replacementPlaceholder")}
              className="px-3 py-2 rounded-sm bg-surface-variant text-xs text-foreground placeholder:text-foreground-variant perfect-flat"
            />
            <Btn size="md" variant="primary" onClick={() => void onAddCorrectionRule()}>
              {t("common.add")}
            </Btn>
          </div>
          <div className="flex flex-wrap gap-2">
            {correctionRules.length === 0 && (
              <span className="text-xs text-foreground-variant">{t("vocab.corrections.empty")}</span>
            )}
            {correctionRules.map((rule) => (
              <CorrectionRuleChip
                key={rule.id}
                rule={rule}
                onToggle={() => void onToggleCorrectionRule(rule)}
                onRemove={() => void onRemoveCorrectionRule(rule.id)}
              />
            ))}
          </div>
        </div>
      </section>
      <section className="p-4">
        <div className="mb-2 text-xs text-foreground">{t("vocab.sectionTitle")}</div>
        <div className="flex gap-2">
          <input
            ref={inputRef}
            placeholder={t("vocab.placeholder")}
            onKeyDown={onKeyDown}
            className="px-3 py-2 w-full rounded-sm bg-surface-variant text-xs text-foreground placeholder:text-foreground-variant perfect-flat"
          />
          <Btn variant="primary" onClick={onAdd}>
            {t("common.add")}
          </Btn>
          <Btn variant="ghost" onClick={() => void onClearAll()} disabled={entries.length === 0}>
            {t("common.clear")}
          </Btn>
        </div>
        <div className="mt-2 flex flex-wrap gap-2">
          {loading && <div className="text-xs text-foreground-variant">{t("common.loading")}</div>}
          {!loading && error && <div className="text-xs text-destructive">{t("vocab.loadFailed", { err: error })}</div>}
          {!loading && !error && entries.length === 0 && (
            <div className="text-xs text-foreground-variant">{t("vocab.empty")}</div>
          )}
          {!error &&
            entries.map((e) => (
              <VocabChip key={e.id} entry={e} onRemove={() => onRemove(e.id)} onToggle={() => onToggle(e)} />
            ))}
        </div>
      </section>
    </Card>
  );
}

interface CorrectionRuleChipProps {
  rule: CorrectionRule;
  onToggle: () => void;
  onRemove: () => void;
}

function CorrectionRuleChip({ rule, onToggle, onRemove }: CorrectionRuleChipProps) {
  const { t } = useTranslation();
  const enabled = rule.enabled;
  return (
    <span
      className={`inline-flex items-center gap-1 py-1 px-2 rounded-full border border-border/20 text-xs ${enabled ? "bg-surface opacity-100" : "bg-surface-variant opacity-40"}`}
    >
      <button
        onClick={onToggle}
        title={enabled ? t("vocab.corrections.tipDisabled") : t("vocab.corrections.tipEnabled")}
        className="bg-transparent border-0 p-0 text-xs text-foreground"
      >
        {rule.pattern} → {rule.replacement}
      </button>
      <button
        onClick={onRemove}
        aria-label={t("vocab.corrections.removeAria")}
        className="p-2 rounded-full border-0 bg-foreground text-background hover:bg-primary transition-colors duration-200 perfect-flat"
      >
        ×
      </button>
    </span>
  );
}

interface VocabChipProps {
  entry: DictionaryEntry;
  onRemove: () => void;
  onToggle: () => void;
}

function VocabChip({ entry, onRemove, onToggle }: VocabChipProps) {
  const { t } = useTranslation();
  const enabled = entry.enabled;
  return (
    <span
      className={`self-start inline-flex items-center gap-1 py-1 px-2 rounded-full border border-border/20 text-xs text-foreground transition-colors duration-200 ${enabled ? `opacity-100 ${entry.hits > 0 ? "bg-secondary/40" : "bg-surface"}` : "bg-surface-variant opacity-40"}`}
    >
      <button
        onClick={onToggle}
        title={enabled ? t("vocab.tipDisabled") : t("vocab.tipEnabled")}
        className="bg-transparent border-0 p-0 text-xs text-foreground"
      >
        {entry.phrase}
      </button>
      <span
        className={`min-w-[18px] max-h-[18px] p-1 rounded-full text-[10px] inline-flex items-center justify-center ${entry.hits > 0 && enabled ? "bg-secondary/40 text-foreground" : "bg-foreground/20 text-foreground-variant"}`}
      >
        {entry.hits}
      </span>
      <button
        onClick={onRemove}
        aria-label={t("vocab.removeAria")}
        className="w-4 h-4 p-0 border-0 bg-transparent text-foreground hover:text-primary transition-colors duration-200 inline-flex items-center justify-center"
      >
        <svg width="8" height="8" viewBox="0 0 8 8">
          <path d="M1 1l6 6M7 1l-6 6" stroke="currentColor" strokeWidth="1.5" />
        </svg>
      </button>
    </span>
  );
}
