// Vocab.tsx — interfaces with Tauri backend list_vocab / add_vocab / remove_vocab / set_vocab_enabled.
// Data is persisted to the backend dictionary.json.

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
} from "../lib/ipc";
import type { CorrectionRule, DictionaryEntry, VocabPreset } from "../lib/types";
import { DEFAULT_VOCAB_PRESETS, loadVocabPresets, persistVocabPresets } from "../lib/vocabPresets";
import { Btn, Card, PageHeader } from "./Atoms";

const NEW_PRESET_DRAFT_ID = "__new__";
const NUM_TOKEN = "{num}";

function isSupportedCorrectionRule(pattern: string, replacement: string) {
  const tokenCount = pattern.split(NUM_TOKEN).length - 1;
  if (!pattern) return false;
  if (tokenCount > 1) return false;
  if (replacement.includes(NUM_TOKEN) && tokenCount === 0) return false;
  if (tokenCount === 1) {
    const [prefix, suffix] = pattern.split(NUM_TOKEN);
    return Boolean(prefix || suffix);
  }
  return true;
}

export function Vocab({ hideHeader }: { hideHeader?: boolean }) {
  const { t } = useTranslation();
  const [entries, setEntries] = useState<DictionaryEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const inputRef = useRef<HTMLInputElement>(null);

  const [error, setError] = useState<string | null>(null);
  const [presets, setPresets] = useState<VocabPreset[]>(DEFAULT_VOCAB_PRESETS);
  const [selectedPresetIds, setSelectedPresetIds] = useState<string[]>([]);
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
      // Previously no try/catch, backend decode failure caused spinner to permanently freeze.
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  };

  const refreshCorrectionRules = async () => {
    try {
      const data = await listCorrectionRules();
      setCorrectionRules(data);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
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
      .catch((err) => setError(err instanceof Error ? err.message : String(err)));
    // Subscribe to backend vocab:updated: pushed by coordinator after each dictation ends and record_hits triggers.
    // While Vocab page is open, users can see hit counts accumulate in real time without switching tabs.
    if (!isTauri) return;
    let unlisten: (() => void) | undefined;
    let cancelled = false;
    (async () => {
      const { listen } = await import("@tauri-apps/api/event");
      const handle = await listen("vocab:updated", () => {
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
    await addVocab(phrase);
    if (inputRef.current) inputRef.current.value = "";
    refresh();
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
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const onRemoveCorrectionRule = async (id: string) => {
    try {
      await removeCorrectionRule(id);
      setCorrectionRules((prev) => prev.filter((r) => r.id !== id));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const onToggleCorrectionRule = async (rule: CorrectionRule) => {
    const next = !rule.enabled;
    setCorrectionRules((prev) => prev.map((r) => (r.id === rule.id ? { ...r, enabled: next } : r)));
    try {
      await setCorrectionRuleEnabled(rule.id, next);
    } catch (err) {
      setCorrectionRules((prev) => prev.map((r) => (r.id === rule.id ? { ...r, enabled: rule.enabled } : r)));
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const onRemove = async (id: string) => {
    await removeVocab(id);
    setEntries((prev) => prev.filter((e) => e.id !== id));
  };

  const onToggle = async (entry: DictionaryEntry) => {
    const next = !entry.enabled;
    // Optimistically update UI; rollback on backend failure and show error to user,
    // avoiding the confusing state where UI shows "disabled" but ASR/polish is still injecting this entry. issue #60.
    setEntries((prev) => prev.map((e) => (e.id === entry.id ? { ...e, enabled: next } : e)));
    try {
      await setVocabEnabled(entry.id, next);
    } catch (err) {
      setEntries((prev) => prev.map((e) => (e.id === entry.id ? { ...e, enabled: entry.enabled } : e)));
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const togglePreset = (id: string) => {
    setSelectedPresetIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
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
    const phrases = Array.from(
      new Set(
        presetPhrasesDraft
          .split(/[,\n]/)
          .map((s) => s.trim())
          .filter(Boolean),
      ),
    );
    const next =
      editingPresetId === NEW_PRESET_DRAFT_ID ?
        [...presets, { id: `user-${Date.now()}`, name, phrases }]
      : presets.map((p) => (p.id === editingPresetId ? { ...p, name, phrases } : p));
    try {
      await persistVocabPresets(next);
      setPresets(next);
      setEditingPresetId(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const createPreset = () => {
    setEditingPresetId(NEW_PRESET_DRAFT_ID);
    setPresetNameDraft(t("vocab.presets.newPreset"));
    setPresetPhrasesDraft("");
  };

  const applySelectedPresets = async () => {
    const selected = presets.filter((p) => selectedPresetIds.includes(p.id));
    if (selected.length === 0) return;
    const byPhrase = new Map<string, DictionaryEntry[]>();
    const addedPhrases = new Set<string>();
    for (const entry of entries) {
      const key = entry.phrase.trim().toLowerCase();
      if (!byPhrase.has(key)) byPhrase.set(key, []);
      byPhrase.get(key)?.push(entry);
    }
    let failures = 0;
    for (const p of selected) {
      for (const phrase of p.phrases) {
        const key = phrase.trim().toLowerCase();
        if (addedPhrases.has(key)) continue;
        const existing = byPhrase.get(key) || [];
        if (existing.length === 0) {
          try {
            await addVocab(phrase);
            addedPhrases.add(key);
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
    }
    await refresh();
    if (failures > 0) {
      setError(`部分词条添加失败（${failures}）`);
    }
  };

  return (
    <>
      {!hideHeader && (
        <PageHeader
          kicker={t("vocab.kicker")}
          title={t("vocab.title")}
          desc={t("vocab.desc")}
          right={
            <div className="flex gap-2">
              <Btn icon="refresh" variant="ghost" size="sm" onClick={refreshAll}>
                {t("common.refresh")}
              </Btn>
            </div>
          }
        />
      )}
      <Card padding={0}>
        <section className="border-b border-border px-[18px] py-[18px]">
          <div className="mb-3">
            <div className="text-sm font-semibold">{t("vocab.presets.title")}</div>
            <div className="text-xs text-foreground-variant mt-[3px] leading-relaxed">{t("vocab.presets.tip")}</div>
          </div>
          <div className="flex gap-2 items-center flex-wrap">
            {presets.map((p) => (
              <button
                key={p.id}
                onClick={() => togglePreset(p.id)}
                className={`border border-border rounded-full px-2.5 py-1 text-xs ${selectedPresetIds.includes(p.id) ? "bg-primary/15" : "bg-surface-variant"}`}
              >
                {p.name}
              </button>
            ))}
            <Btn size="sm" variant="ghost" onClick={createPreset}>
              {t("vocab.presets.create")}
            </Btn>
            <Btn size="sm" variant="primary" onClick={applySelectedPresets}>
              {t("vocab.presets.apply")}
            </Btn>
          </div>
          {editingPresetId && (
            <div className="mt-2.5 grid gap-2">
              <input
                value={presetNameDraft}
                onChange={(e) => setPresetNameDraft(e.target.value)}
                placeholder={t("vocab.presets.namePlaceholder")}
              />
              <textarea
                value={presetPhrasesDraft}
                onChange={(e) => setPresetPhrasesDraft(e.target.value)}
                placeholder={t("vocab.presets.wordsPlaceholder")}
                rows={3}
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
          {!editingPresetId && presets.length > 0 && (
            <div className="mt-2.5 flex gap-2 flex-wrap">
              {presets.map((p) => (
                <Btn key={`${p.id}-edit`} size="sm" variant="ghost" onClick={() => startEditPreset(p)}>
                  {t("vocab.presets.edit", { name: p.name })}
                </Btn>
              ))}
            </div>
          )}
        </section>
        <section className="border-b border-border px-[18px] py-[18px]">
          <div className="mb-3">
            <div className="text-sm font-semibold">{t("vocab.corrections.title")}</div>
            <div className="text-xs text-foreground-variant mt-[3px] leading-relaxed">{t("vocab.corrections.tip")}</div>
          </div>
          <div className="grid gap-2.5">
            <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)_auto] gap-2 items-center">
              <input
                value={rulePatternDraft}
                onChange={(e) => setRulePatternDraft(e.target.value)}
                placeholder={t("vocab.corrections.patternPlaceholder")}
                className="h-8 px-2.5 border border-border rounded-lg bg-surface-variant"
              />
              <span className="text-foreground-variant text-xs">→</span>
              <input
                value={ruleReplacementDraft}
                onChange={(e) => setRuleReplacementDraft(e.target.value)}
                placeholder={t("vocab.corrections.replacementPlaceholder")}
                className="h-8 px-2.5 border border-border rounded-lg bg-surface-variant"
              />
              <Btn size="sm" variant="primary" onClick={() => void onAddCorrectionRule()}>
                {t("common.add")}
              </Btn>
            </div>
            <div className={`flex flex-wrap gap-2 ${correctionRules.length ? "" : "min-h-5"}`}>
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
        <section className="px-[18px] py-[18px]">
          <div className="mb-3">
            <div className="text-sm font-semibold">{t("vocab.sectionTitle")}</div>
            <div className="text-xs text-foreground-variant mt-[3px] leading-relaxed">{t("vocab.tip")}</div>
          </div>
          <div className="flex gap-2">
            <input
              ref={inputRef}
              placeholder={t("vocab.placeholder")}
              onKeyDown={onKeyDown}
              className="flex-1 h-9 px-3 border border-border rounded-lg text-[13px] font-inherit bg-surface-variant transition-colors duration-150"
            />
            <Btn variant="primary" icon="plus" onClick={onAdd}>
              {t("common.add")}
            </Btn>
          </div>
          <div className="mt-3 flex flex-wrap gap-2 min-h-20">
            {loading && <div className="text-xs text-foreground-variant">{t("common.loading")}</div>}
            {!loading && error && (
              <div className="text-xs text-destructive leading-relaxed">{t("vocab.loadFailed", { err: error })}</div>
            )}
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
      <style>{`
        @keyframes pi-chip-in {
          from { opacity: 0; transform: scale(.92); filter: blur(5px); }
          to   { opacity: 1; transform: scale(1); filter: blur(0); }
        }
      `}</style>
    </>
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
      className={`inline-flex items-center gap-1.5 py-[5px] pl-2.5 pr-2 rounded-full border border-border font-mono text-xs ${enabled ? "bg-surface opacity-100" : "bg-surface-variant opacity-55"}`}
    >
      <button
        onClick={onToggle}
        title={enabled ? t("vocab.corrections.tipDisabled") : t("vocab.corrections.tipEnabled")}
        className="bg-transparent border-0 p-0 text-inherit font-inherit cursor-default"
      >
        {rule.pattern} → {rule.replacement}
      </button>
      <button
        onClick={onRemove}
        aria-label={t("vocab.corrections.removeAria")}
        className="w-[18px] h-[18px] rounded-full border-0 bg-foreground/[0.06] text-foreground-variant cursor-default"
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
      className={`self-start inline-flex items-center gap-1.5 py-[5px] pl-3 pr-2.5 rounded-full border border-border font-mono text-xs text-foreground transition-colors duration-150 animate-[pi-chip-in_0.22s_cubic-bezier(.16,1,.3,1)] ${enabled ? (entry.hits > 0 ? "bg-primary/15" : "bg-surface") + " opacity-100" : "bg-surface-variant opacity-55"}`}
    >
      <button
        onClick={onToggle}
        title={enabled ? t("vocab.tipDisabled") : t("vocab.tipEnabled")}
        className="bg-transparent border-0 p-0 text-inherit font-inherit cursor-default"
      >
        {entry.phrase}
      </button>
      <span
        className={`min-w-[18px] h-[18px] px-[5px] rounded-full text-[10px] font-semibold inline-flex items-center justify-center ${entry.hits > 0 && enabled ? "bg-primary text-primary-foreground" : "bg-foreground/[0.06] text-foreground-variant"}`}
      >
        {entry.hits}
      </span>
      <button
        onClick={onRemove}
        aria-label={t("vocab.removeAria")}
        className="w-3.5 h-3.5 p-0 border-0 rounded-full bg-transparent text-foreground-variant inline-flex items-center justify-center cursor-default"
      >
        <svg width="8" height="8" viewBox="0 0 8 8">
          <path d="M1 1l6 6M7 1l-6 6" stroke="currentColor" strokeWidth="1.4" />
        </svg>
      </button>
    </span>
  );
}
