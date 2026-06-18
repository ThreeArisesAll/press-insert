// History.tsx — connects to Tauri backend list_history / delete_history_entry / clear_history.
// Real data comes from backend history.json.

import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Icon } from "../components/Icon";
import { detectOS } from "../components/WindowChrome";
import { formatComboLabel } from "../lib/hotkey";
import { clearHistory, deleteHistoryEntry, listHistory, readAudioRecording } from "../lib/ipc";
import type { DictationSession, PolishMode } from "../lib/types";
import { useHotkeySettings } from "../state/HotkeySettingsContext";
import { Btn, Card, PageHeader, Pill } from "./Atoms";

function useFilters(): Array<{ id: "all" | PolishMode; label: string }> {
  const { t } = useTranslation();
  return [
    { id: "all", label: t("history.filterAll") },
    { id: "raw", label: t("style.modes.raw.name") },
    { id: "light", label: t("style.modes.light.name") },
    { id: "structured", label: t("style.modes.structured.name") },
    { id: "formal", label: t("style.modes.formal.name") },
  ];
}

function useModeLabel(): Record<PolishMode, string> {
  const { t } = useTranslation();
  return {
    raw: t("style.modes.raw.name"),
    light: t("style.modes.light.name"),
    structured: t("style.modes.structured.name"),
    formal: t("style.modes.formal.name"),
  };
}

export function History({ hideHeader }: { hideHeader?: boolean }) {
  const { t } = useTranslation();
  const os = detectOS();
  const FILTERS = useFilters();
  const MODE_LABEL = useModeLabel();
  const [filter, setFilter] = useState<"all" | PolishMode>("all");
  const [items, setItems] = useState<DictationSession[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [justCopied, setJustCopied] = useState(false);
  // Lazily-detected "recording file missing" state: after retention / entry count cap cleanup,
  // the wav file may have been deleted, but the history entry's hasAudioRecording may still be true.
  // When either component (play / export) first IPC gets 'recording not found', add the id here.
  // After that, rendering logic for the button changes to false, avoiding repeated clicks that
  // yield the same error. Fix per pr_agent "Missing file check" feedback.
  const [audioMissingIds, setAudioMissingIds] = useState<Set<string>>(() => new Set());
  const markAudioMissing = useCallback((id: string) => {
    setAudioMissingIds((prev) => {
      if (prev.has(id)) return prev;
      const next = new Set(prev);
      next.add(id);
      return next;
    });
  }, []);
  const { prefs } = useHotkeySettings();

  const refresh = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const data = await listHistory();
      setItems(data);
      setActionError(null);
      setSelectedId((prev) => (prev && data.some((s) => s.id === prev) ? prev : (data[0]?.id ?? null)));
    } catch (error) {
      console.error("[history] failed to load history", error);
      setLoadError(errorMessage(error));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const filtered = useMemo(() => (filter === "all" ? items : items.filter((s) => s.mode === filter)), [items, filter]);
  const item = useMemo(() => filtered.find((s) => s.id === selectedId) || filtered[0], [filtered, selectedId]);

  const onClear = async () => {
    if (items.length === 0) return;
    if (!confirm(t("history.confirmClear", { count: items.length }))) return;
    setActionError(null);
    try {
      await clearHistory();
      setItems([]);
      setSelectedId(null);
    } catch (error) {
      console.error("[history] failed to clear history", error);
      setActionError(t("history.clearFailed", { err: errorMessage(error) }));
    }
  };

  const onDelete = async () => {
    if (!item) return;
    const deletedId = item.id;
    setActionError(null);
    try {
      await deleteHistoryEntry(deletedId);
      setItems((prev) => prev.filter((s) => s.id !== deletedId));
      setSelectedId((current) => (current === deletedId ? null : current));
    } catch (error) {
      console.error("[history] failed to delete history entry", error);
      setActionError(t("history.deleteFailed", { err: errorMessage(error) }));
    }
  };

  const onCopy = async () => {
    if (!item) return;
    try {
      if (!navigator.clipboard?.writeText) {
        throw new Error("clipboard unavailable");
      }
      await navigator.clipboard.writeText(item.finalText);
      setActionError(null);
      setJustCopied(true);
      window.setTimeout(() => setJustCopied(false), 1500);
    } catch (error) {
      console.error("[history] failed to copy entry", error);
      setActionError(t("history.copyFailed", { err: errorMessage(error) }));
    }
  };

  const onExportAudio = async () => {
    if (!item || !item.hasAudioRecording) return;
    try {
      const bytes = await readAudioRecording(item.id);
      if (bytes.byteLength === 0) throw new Error("empty recording");
      const buffer = new ArrayBuffer(bytes.byteLength);
      new Uint8Array(buffer).set(bytes);
      const blob = new Blob([buffer], { type: "audio/wav" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `press-insert-recording-${item.id}.wav`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      // Browser triggers download asynchronously; revoking immediately may be interrupted occasionally. Delay 60s as backup.
      window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
      setActionError(null);
    } catch (error) {
      console.error("[history] failed to export recording", error);
      const msg = errorMessage(error);
      // wav was cleaned up by retention / entry count cap: hide the button, don't show error (user did nothing wrong).
      if (msg.includes("recording not found") || msg.includes("not found")) {
        markAudioMissing(item.id);
        return;
      }
      setActionError(t("history.exportFailed", { err: msg }));
    }
  };

  return (
    <div className="flex flex-col h-full min-h-0">
      {!hideHeader && (
        <PageHeader
          kicker={t("history.kicker")}
          title={t("history.title")}
          desc={t("history.desc")}
          right={
            <div className="flex gap-2">
              <Btn icon="refresh" variant="ghost" size="sm" onClick={() => void refresh()}>
                {t("common.refresh")}
              </Btn>
              <Btn icon="trash" variant="ghost" size="sm" onClick={onClear}>
                {t("common.clear")}
              </Btn>
            </div>
          }
        />
      )}
      <div className="grid grid-cols-[300px_1fr] gap-3.5 flex-1 min-h-0">
        <Card padding={0} className="flex flex-col overflow-hidden">
          <div className="px-3.5 py-3 border-b border-border">
            <div className="flex items-center gap-1.5 px-2.5 py-1.5 text-xs border border-border rounded-lg bg-surface-variant text-foreground-variant">
              <Icon name="search" size={12} />
              <span className="flex-1">{t("history.summary", { total: items.length, shown: filtered.length })}</span>
            </div>
            <div className="flex gap-1 flex-wrap mt-2.5">
              {FILTERS.map((f) => (
                <button
                  key={f.id}
                  onClick={() => setFilter(f.id)}
                  className={
                    "px-2 py-0.5 text-[11px] rounded-full cursor-default font-medium transition-colors duration-150 " +
                    (filter === f.id ?
                      "bg-foreground text-background border border-foreground"
                    : "bg-transparent text-foreground-variant border border-border")
                  }
                >
                  {f.label}
                </button>
              ))}
            </div>
          </div>
          <div className="pi-thinscroll flex-1 overflow-auto p-1.5">
            {actionError && (
              <div className="m-2 px-2.5 py-2 rounded-lg bg-destructive/8 text-destructive text-xs leading-relaxed">
                {actionError}
              </div>
            )}
            {loading && <div className="p-4 text-xs text-foreground-variant">{t("common.loading")}</div>}
            {!loading && loadError && (
              <div className="p-4 text-xs text-foreground-variant flex flex-col items-start gap-2.5">
                <span>{t("history.loadFailed", { err: loadError })}</span>
                <Btn size="sm" variant="ghost" onClick={() => void refresh()}>
                  {t("history.retry")}
                </Btn>
              </div>
            )}
            {!loading && !loadError && filtered.length === 0 && (
              <div className="p-4 text-xs text-foreground-variant">
                {t("history.empty", { trigger: prefs ? formatComboLabel(prefs.dictationHotkey) : "" })}
              </div>
            )}
            {!loadError &&
              filtered.map((s) => (
                <button
                  key={s.id}
                  onClick={() => setSelectedId(s.id)}
                  className={
                    "w-full px-3 py-2.5 text-left flex flex-col gap-1 border-0 rounded-lg cursor-default mb-px transition-colors duration-150 " +
                    (selectedId === s.id ? "bg-primary/6" : "bg-transparent")
                  }
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-mono text-foreground-variant">{formatTime(s.createdAt)}</span>
                    <span className="text-[10px] text-foreground-variant font-mono">
                      {formatDuration(s.durationMs, t)}
                    </span>
                  </div>
                  <div className="text-xs text-foreground leading-relaxed line-clamp-2">
                    {s.finalText.split("\n")[0]}
                  </div>
                  <div>
                    <Pill size="sm" tone={s.mode === "raw" ? "outline" : "default"}>
                      {MODE_LABEL[s.mode]}
                    </Pill>
                  </div>
                </button>
              ))}
          </div>
        </Card>

        <Card padding={20} className="pi-thinscroll overflow-auto">
          {item ?
            <>
              <div className="flex items-center justify-between mb-3.5">
                <div className="flex items-center gap-2.5">
                  <span className="text-[13px] font-mono text-foreground-variant">{formatTime(item.createdAt)}</span>
                  <Pill size="sm" tone="default">
                    {MODE_LABEL[item.mode]}
                  </Pill>
                  <span className="text-[11px] text-foreground-variant">{formatDuration(item.durationMs, t)}</span>
                </div>
                <div className="flex gap-1.5">
                  <Btn icon={justCopied ? "check" : "copy"} variant="ghost" size="sm" onClick={() => void onCopy()}>
                    {justCopied ? t("common.copied") : t("common.copy")}
                  </Btn>
                  {item.hasAudioRecording && !audioMissingIds.has(item.id) && (
                    <Btn icon="download" variant="ghost" size="sm" onClick={() => void onExportAudio()}>
                      {t("history.exportRecording")}
                    </Btn>
                  )}
                  <Btn icon="trash" variant="ghost" size="sm" onClick={onDelete}>
                    {t("common.delete")}
                  </Btn>
                </div>
              </div>
              {item.hasAudioRecording && !audioMissingIds.has(item.id) && (
                <AudioRecordingPlayer sessionId={item.id} onMissing={() => markAudioMissing(item.id)} key={item.id} />
              )}
              <div className="grid grid-cols-2 gap-3">
                <div className="p-3.5 border border-border rounded-[10px] bg-surface-variant">
                  <div className="mb-2.5">
                    <Pill size="sm" tone="outline">
                      {t("history.rawLabel")}
                    </Pill>
                  </div>
                  <p className="m-0 text-[13px] leading-[1.7] text-foreground whitespace-pre-wrap">
                    {item.rawTranscript || t("history.rawEmpty")}
                  </p>
                </div>
                <div className="p-3.5 border border-primary rounded-[10px] bg-primary/15">
                  <div className="mb-2.5">
                    <Pill size="sm" tone="main">
                      {MODE_LABEL[item.mode]}
                    </Pill>
                  </div>
                  <p className="m-0 text-[13px] leading-[1.7] text-foreground whitespace-pre-line">{item.finalText}</p>
                </div>
              </div>
              <div className="mt-[18px] pt-3.5 border-t border-border/20 flex gap-[18px] text-[11px] text-foreground-variant flex-wrap">
                {item.appName && (
                  <span>
                    {t("history.insertedTo")} <b className="text-foreground">{item.appName}</b>
                  </span>
                )}
                <span>{t("history.chars", { count: item.finalText.length })}</span>
                {item.dictionaryEntryCount != null && item.dictionaryEntryCount > 0 && (
                  <span>{t("history.vocabHits", { count: item.dictionaryEntryCount })}</span>
                )}
                <span>
                  {item.insertStatus === "inserted" ?
                    t("history.inserted")
                  : item.insertStatus === "pasteSent" ?
                    t("history.pasteSent")
                  : item.insertStatus === "copiedFallback" ?
                    t("history.copiedFallback", { shortcut: os === "mac" ? "⌘V" : "Ctrl+V" })
                  : t("history.insertFailed")}
                </span>
              </div>
            </>
          : <div className="p-10 text-center text-[13px] text-foreground-variant">
              {loading ?
                t("common.loading")
              : loadError ?
                t("history.loadFailed", { err: loadError })
              : t("history.selectHint")}
            </div>
          }
        </Card>
      </div>
    </div>
  );
}

function errorMessage(error: unknown): string {
  if (typeof error === "string") return error;
  if (error instanceof Error) return error.message;
  return String(error);
}

/** Renders when session.hasAudioRecording is true: a load button that switches to native audio controls
 * once bytes are received. Blob URL is revoked on component unmount to avoid leaks.
 * `onMissing` is triggered when backend returns 'recording not found' (wav was pruned), letting
 * the parent permanently hide the button so the user doesn't keep clicking and getting the same error. */
function AudioRecordingPlayer({ sessionId, onMissing }: { sessionId: string; onMissing?: () => void }) {
  const { t } = useTranslation();
  const [url, setUrl] = useState<string | null>(null);
  const [status, setStatus] = useState<"idle" | "loading" | "ready" | "error">("idle");
  const [errorText, setErrorText] = useState<string | null>(null);

  useEffect(() => {
    return () => {
      if (url) URL.revokeObjectURL(url);
    };
  }, [url]);

  const load = async () => {
    setStatus("loading");
    setErrorText(null);
    try {
      const bytes = await readAudioRecording(sessionId);
      if (bytes.byteLength === 0) throw new Error("empty recording");
      // typed array is not directly BlobPart under strict TS lib; construct a separate ArrayBuffer then cast.
      const buffer = new ArrayBuffer(bytes.byteLength);
      new Uint8Array(buffer).set(bytes);
      const blob = new Blob([buffer], { type: "audio/wav" });
      const objectUrl = URL.createObjectURL(blob);
      setUrl(objectUrl);
      setStatus("ready");
    } catch (error) {
      console.error("[history] load recording failed", error);
      const msg = errorMessage(error);
      // File cleaned up: notify parent to hide button group, don't show error UI (user did nothing wrong).
      if (msg.includes("recording not found") || msg.includes("not found")) {
        onMissing?.();
        return;
      }
      setStatus("error");
      setErrorText(msg);
    }
  };

  if (status === "ready" && url) {
    return (
      <div className="mb-3.5">
        <audio src={url} controls preload="auto" autoPlay className="w-full" />
      </div>
    );
  }
  return (
    <div className="mb-3.5 flex items-center gap-2.5">
      <Btn icon="play" variant="ghost" size="sm" onClick={() => void load()} disabled={status === "loading"}>
        {status === "loading" ? t("history.audioLoading") : t("history.playRecording")}
      </Btn>
      {status === "error" && <span className="text-[11px] text-destructive">{errorText}</span>}
    </div>
  );
}

function formatTime(iso: string): string {
  const d = new Date(iso);
  if (isNaN(d.getTime())) return iso;
  const now = new Date();
  const sameDay = d.toDateString() === now.toDateString();
  const pad = (n: number) => String(n).padStart(2, "0");
  if (sameDay) return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  return `${d.getMonth() + 1}/${d.getDate()} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function formatDuration(ms: number | null, t: ReturnType<typeof useTranslation>["t"]): string {
  if (ms == null || ms <= 0) return "—";
  const sec = ms / 1000;
  if (sec < 60) return t("common.durationSeconds", { value: sec.toFixed(1) });
  return t("common.durationMinutes", { value: (sec / 60).toFixed(1) });
}
