// QaPanel.tsx — Selection ask floating window v2 (issue #118 v2).
//
// Trigger chain (v2 dual hotkey):
//   1) User presses Cmd+Shift+; (default) → backend toggles floating window visibility.
//      When shown, emits `qa:state { kind: "idle", messages: [] }`.
//   2) When window is visible, user presses rightOption (main dictation key reuse) → starts recording;
//      press again → ASR + LLM; backend pushes `qa:state { kind: "answer", messages: [...] }`.
//   3) After answer, user can continue pressing Option for multi-turn questions, messages accumulate.
//
// Closing: Esc / Close button / press Cmd+Shift+; again → qa_window_dismiss → backend clears history + hides window.
// **No longer auto-close** (v1's blur / 30s timeout removed): window stays while user thinks through multiple turns.

import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { getSettings, isTauri, qaWindowDismiss, qaWindowPin } from "../lib/ipc";
import type { QaChatMessage, QaStatePayload, UserPreferences } from "../lib/types";
import { getHotkeyBindingLabel } from "../lib/hotkey";
import { renderQaMarkdown, renderQaPlainText } from "../lib/qaMarkdown";

const SELECTION_PREVIEW_MAX = 60;

type Status = "idle" | "recording" | "thinking" | "error";

export function QaPanel() {
  const { t, i18n } = useTranslation();
  const [messages, setMessages] = useState<QaChatMessage[]>([]);
  const [status, setStatus] = useState<Status>("idle");
  const [errorMsg, setErrorMsg] = useState<string>("");
  const [selectionPreview, setSelectionPreview] = useState<string>("");
  const [pinned, setPinned] = useState(false);
  /** Streaming LLM answer: answer_delta accumulates, cleared when answer event arrives (final content already in messages). */
  const [streamingAnswer, setStreamingAnswer] = useState<string>("");
  /** Recording level: 0..1. Backend emits qa:level every ~33ms per frame. See issue #162. */
  const [level, setLevel] = useState<number>(0);
  /** User's current recording hotkey label (e.g. "Right Option" / "Right Alt"). issue #205:
   *  Original hardcoded "Option", Windows users don't have this key, text was misleading.
   *  Read prefs and dynamically display via i18n interpolation, so both platform and user config are reflected. */
  const [recordHotkeyLabel, setRecordHotkeyLabel] = useState<string>(() => i18n.t("hotkey.fallback"));
  const tRef = useRef(t);
  tRef.current = t;

  // ── Backend event subscription (subscribed once on mount, never resubscribed) ───────────────────
  useEffect(() => {
    if (!isTauri) return;
    let unlistenState: (() => void) | undefined;
    let unlistenDismiss: (() => void) | undefined;
    let unlistenLevel: (() => void) | undefined;
    let unlistenPrefs: (() => void) | undefined;
    let cancelled = false;
    (async () => {
      try {
        const { listen } = await import("@tauri-apps/api/event");
        const stateHandle = await listen<QaStatePayload>("qa:state", (event) => {
          const payload = event.payload;
          if (payload.messages) {
            setMessages(payload.messages);
          }
          switch (payload.kind) {
            case "idle":
              setStatus("idle");
              setSelectionPreview("");
              setErrorMsg("");
              setStreamingAnswer("");
              setLevel(0);
              break;
            case "recording":
              setStatus("recording");
              setSelectionPreview(payload.selection_preview ?? "");
              setErrorMsg("");
              setStreamingAnswer("");
              break;
            case "loading":
              // ASR is finalizing, user message not yet pushed — transition frame.
              // Switch to thinking view early to avoid hundreds of ms of missing feedback while UI is stuck on recording.
              // See issue #161.
              setStatus("thinking");
              setSelectionPreview("");
              setErrorMsg("");
              setStreamingAnswer("");
              setLevel(0);
              break;
            case "thinking":
              setStatus("thinking");
              setSelectionPreview("");
              setErrorMsg("");
              setStreamingAnswer("");
              setLevel(0);
              break;
            case "answer_delta":
              // Streaming delta. Remains in thinking state until the answer event is finalized, then returns to idle.
              if (payload.chunk) {
                setStreamingAnswer((prev) => prev + payload.chunk);
              }
              break;
            case "answer":
              setStatus("idle");
              setSelectionPreview("");
              setErrorMsg("");
              // messages already finalized via setMessages above, clear streaming buffer to avoid ghosting with final bubble.
              setStreamingAnswer("");
              setLevel(0);
              break;
            case "error":
              setStatus("error");
              setErrorMsg(payload.error ?? tRef.current("qa.error"));
              setStreamingAnswer("");
              setLevel(0);
              break;
          }
        });
        const dismissHandle = await listen<unknown>("qa:dismiss", () => {
          setPinned(false);
          void qaWindowDismiss();
        });
        // qa:level — recording level, throttled ~33ms per frame. See issue #162.
        const levelHandle = await listen<{ level: number }>("qa:level", (event) => {
          setLevel(event.payload.level ?? 0);
        });
        // prefs:changed — broadcast by backend after set_settings. issue #205: QA floating window runs in
        // a separate webview without HotkeySettingsContext; if user changes recording key in main window,
        // the "{recordHotkey}" text in the floating window must update immediately, otherwise it stays stale.
        const prefsHandle = await listen<UserPreferences>("prefs:changed", (event) => {
          setRecordHotkeyLabel(getHotkeyBindingLabel(event.payload?.hotkey));
        });
        if (cancelled) {
          stateHandle();
          dismissHandle();
          levelHandle();
          prefsHandle();
        } else {
          unlistenState = stateHandle;
          unlistenDismiss = dismissHandle;
          unlistenLevel = levelHandle;
          unlistenPrefs = prefsHandle;
        }
      } catch (error) {
        console.error("[QaPanel] listener setup failed", error);
      }
    })();
    return () => {
      cancelled = true;
      unlistenState?.();
      unlistenDismiss?.();
      unlistenLevel?.();
      unlistenPrefs?.();
    };
  }, []);

  // ── Esc to close ────────────────────────────────────────────────────────
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        void qaWindowDismiss();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);

  // ── Read user's current recording hotkey label for i18n interpolation (issue #205).
  // QaPanel runs in a standalone webview (label="qa") without HotkeySettingsContext,
  // so fetch prefs directly via IPC. When language changes, i18n.t('hotkey.fallback')
  // needs to recalculate, so i18n.language is in the dependency array.
  useEffect(() => {
    if (!isTauri) {
      setRecordHotkeyLabel(i18n.t("hotkey.fallback"));
      return;
    }
    let cancelled = false;
    void getSettings()
      .then((prefs) => {
        if (cancelled) return;
        setRecordHotkeyLabel(getHotkeyBindingLabel(prefs.hotkey));
      })
      .catch((err) => {
        console.warn("[QaPanel] load hotkey label failed", err);
      });
    return () => {
      cancelled = true;
    };
  }, [i18n.language]);

  const onTogglePin = () => {
    const next = !pinned;
    setPinned(next);
    void qaWindowPin(next);
  };

  const onClose = () => {
    void qaWindowDismiss();
  };

  // ── Auto scroll to bottom (when new messages arrive) ─────────────────────────────────────
  const scrollRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
  }, [messages, status]);

  return (
    <div className="backdrop-blur-xl bg-background/55 flex h-screen w-full flex-col overflow-hidden rounded-[14px] border border-foreground/8 text-foreground">
      <Toolbar pinned={pinned} onTogglePin={onTogglePin} onClose={onClose} />
      <div ref={scrollRef} className="flex min-h-0 flex-1 flex-col gap-3 overflow-auto p-4">
        {messages.length === 0 && status === "idle" && <EmptyHint t={t} recordHotkey={recordHotkeyLabel} />}
        {messages.length === 0 && status === "recording" && (
          <RecordingHeader preview={selectionPreview} t={t} level={level} recordHotkey={recordHotkeyLabel} />
        )}
        <MessageList messages={messages} />
        {status === "recording" && messages.length > 0 && (
          <TurnIndicator
            kind="recording"
            t={t}
            preview={selectionPreview}
            level={level}
            recordHotkey={recordHotkeyLabel}
          />
        )}
        {streamingAnswer && <StreamingAssistantBubble markdown={streamingAnswer} />}
        {status === "thinking" && !streamingAnswer && <TurnIndicator kind="thinking" t={t} />}
        {status === "error" && <ErrorRow message={errorMsg} t={t} recordHotkey={recordHotkeyLabel} />}
      </div>
      <StatusBar status={status} t={t} recordHotkey={recordHotkeyLabel} />
    </div>
  );
}

// ── Subcomponents ────────────────────────────────────────────────────────────

interface ToolbarProps {
  pinned: boolean;
  onTogglePin: () => void;
  onClose: () => void;
}

function Toolbar({ pinned, onTogglePin, onClose }: ToolbarProps) {
  const { t } = useTranslation();
  // Dragging (issue #205):
  // - macOS: lib.rs::make_qa_window_draggable_macos sets the entire window movableByWindowBackground=YES at the NSWindow level,
  //   so on macOS the entire background area is draggable.
  // - Windows: NSWindow path doesn't work; use Tauri standard data-tauri-drag-region — mousedown
  //   goes through startDragging() → WM_NCLBUTTONDOWN(HTCAPTION), which also works on focus:false floating windows.
  // Both paths coexist without conflict; data-tauri-drag-region is placed on toolbar's blank spacer,
  // so IconBtn as button child elements still receive normal clicks.
  return (
    <div className="flex h-8 shrink-0 cursor-grab items-center gap-1 border-b border-foreground/[0.06] px-2">
      <div data-tauri-drag-region className="h-full flex-1" />
      <IconBtn label={pinned ? t("qa.unpinTooltip") : t("qa.pinTooltip")} active={pinned} onClick={onTogglePin}>
        <svg width="13" height="13" viewBox="0 0 16 16" fill="none">
          <path
            d="M10.5 2L14 5.5L11.5 8L9.5 7L7 9.5L6.5 9L4 11.5L3 13L4.5 11.5L7 9L6.5 8.5L9 6L8 4L10.5 2Z"
            stroke="currentColor"
            strokeWidth="1.2"
            strokeLinejoin="round"
            fill={pinned ? "currentColor" : "none"}
          />
        </svg>
      </IconBtn>
      <IconBtn label={t("qa.closeTooltip")} onClick={onClose}>
        <svg width="11" height="11" viewBox="0 0 11 11">
          <path d="M1.5 1.5l8 8M9.5 1.5l-8 8" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
        </svg>
      </IconBtn>
    </div>
  );
}

interface IconBtnProps {
  label: string;
  active?: boolean;
  onClick: () => void;
  children: React.ReactNode;
}

function IconBtn({ label, active, onClick, children }: IconBtnProps) {
  return (
    <button
      onClick={onClick}
      title={label}
      aria-label={label}
      className={`inline-flex h-[22px] w-[22px] items-center justify-center rounded-md border-0 p-0 transition-colors duration-150 ${
        active ? "bg-primary/12 text-primary" : "bg-transparent text-foreground-variant"
      }`}
    >
      {children}
    </button>
  );
}

function EmptyHint({ t, recordHotkey }: { t: ReturnType<typeof useTranslation>["t"]; recordHotkey: string }) {
  return (
    <div className="my-auto text-center px-2">
      <div className="mb-1.5 text-[13px] font-semibold text-foreground">{t("qa.emptyTitle", { recordHotkey })}</div>
      <div className="text-xs leading-relaxed text-foreground-variant">{t("qa.emptyDesc", { recordHotkey })}</div>
    </div>
  );
}

function RecordingHeader({
  preview,
  t,
  level,
  recordHotkey,
}: {
  preview: string;
  t: ReturnType<typeof useTranslation>["t"];
  level: number;
  recordHotkey: string;
}) {
  const truncated = useMemo(() => truncate(preview, SELECTION_PREVIEW_MAX), [preview]);
  return (
    <div className="flex flex-col gap-2">
      {truncated && (
        <div className="rounded-lg border border-foreground/[0.06] bg-foreground/[0.035] px-2.5 py-2 text-[11.5px] leading-normal">
          <span className="mr-1 text-foreground-variant">{t("qa.selectionPreview")}</span>
          <span className="text-foreground">{truncated}</span>
        </div>
      )}
      <div className="flex items-center gap-2 text-xs text-foreground">
        <span className="h-2 w-2 animate-[qa-pulse_1.2s_cubic-bezier(.16,1,.3,1)_infinite] rounded-full bg-destructive" />
        {t("qa.recordingHint", { recordHotkey })}
      </div>
      <LevelBar level={level} />
    </div>
  );
}

/** QA recording level bar. Backend qa:level pushes 0..1 every ~33ms per frame. See issue #162. */
function LevelBar({ level }: { level: number }) {
  const pct = Math.min(100, Math.max(0, level * 100));
  return (
    <div className="h-1 w-full overflow-hidden rounded-sm bg-foreground/[0.06]">
      <div className="h-full bg-primary transition-[width] duration-75" style={{ width: `${pct}%` }} />
    </div>
  );
}

function MessageList({ messages }: { messages: QaChatMessage[] }) {
  return (
    <div className="flex flex-col gap-3">
      {messages.map((m, i) => (
        <MessageRow key={i} message={m} />
      ))}
    </div>
  );
}

function MessageRow({ message }: { message: QaChatMessage }) {
  // Hook order is independent of message.role: useMemo runs unconditionally first
  // (html is not rendered for user messages, but the computation is harmless).
  const html = useMemo(() => {
    if (message.role !== "assistant") return "";
    try {
      return renderQaMarkdown(message.content);
    } catch (error) {
      console.error("[qa] failed to render markdown", error);
      return renderQaPlainText(String(message.content ?? ""));
    }
  }, [message.content, message.role]);

  if (message.role === "user") {
    // First turn may contain "# Selected text ... # My question ..." → extract question part to display separately,
    // with selection shown as a faded quote block above.
    const { selection, question } = splitFirstTurnUser(message.content);
    return (
      <div className="flex flex-col items-end gap-1">
        {selection && (
          <div className="max-w-[80%] rounded-[10px] border border-foreground/[0.06] bg-foreground/[0.04] px-2.5 py-1.5 text-[11.5px] italic leading-normal text-foreground-variant">
            <span className="mr-1 text-foreground-variant">{"\u201C"}</span>
            {truncate(selection, 120)}
            <span className="ml-1 text-foreground-variant">{"\u201D"}</span>
          </div>
        )}
        <div className="max-w-[80%] rounded-[14px] rounded-br-1 bg-primary px-3 py-2 text-[13px] leading-snug text-primary-foreground break-words">
          {question}
        </div>
      </div>
    );
  }
  return (
    <div
      className="qa-answer max-w-[92%] self-start rounded-[14px] rounded-bl-1 bg-foreground/[0.04] px-3 py-2 text-[13px] leading-relaxed text-foreground break-words"
      // eslint-disable-next-line react/no-danger
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
}

/** In-progress bubble for streaming LLM answer. Same style as assistant final bubble, with a
 *  blinking caret at the end to indicate generation is ongoing. Markdown renders edge-to-edge; unclosed code blocks won't break —
 *  marked is forgiving on incomplete input (opening token without closing token is treated as inline). */
function StreamingAssistantBubble({ markdown }: { markdown: string }) {
  const html = useMemo(() => {
    try {
      return renderQaMarkdown(markdown);
    } catch (error) {
      console.error("[qa] failed to render streaming markdown", error);
      return renderQaPlainText(String(markdown ?? ""));
    }
  }, [markdown]);
  return (
    <div className="flex flex-col items-start gap-1">
      <div
        className="qa-answer max-w-[92%] self-start rounded-[14px] rounded-bl-1 bg-foreground/[0.04] px-3 py-2 text-[13px] leading-relaxed text-foreground break-words"
        // eslint-disable-next-line react/no-danger
        dangerouslySetInnerHTML={{ __html: html }}
      />
      <span className="ml-3 inline-block h-3 w-1.5 animate-[qa-pulse_0.9s_cubic-bezier(.16,1,.3,1)_infinite] rounded-sm bg-primary" />
    </div>
  );
}

function splitFirstTurnUser(content: string): { selection: string; question: string } {
  // Backend format: `# Selected text\n{sel}\n\n# My question\n{q}`. Simple split, aligned with coordinator.rs.
  const m = content.match(/^# 选区原文\n([\s\S]*?)\n\n# 我的问题\n([\s\S]+)$/);
  if (!m) return { selection: "", question: content };
  return { selection: m[1].trim(), question: m[2].trim() };
}

function TurnIndicator({
  kind,
  preview,
  t,
  level,
  recordHotkey,
}: {
  kind: "recording" | "thinking";
  preview?: string;
  t: ReturnType<typeof useTranslation>["t"];
  level?: number;
  recordHotkey?: string;
}) {
  if (kind === "recording") {
    const truncated = preview ? truncate(preview, SELECTION_PREVIEW_MAX) : "";
    return (
      <div className="flex flex-col gap-1.5">
        {truncated && (
          <div className="mb-1 rounded-lg border border-foreground/[0.06] bg-foreground/[0.035] px-2.5 py-2 text-[11.5px] leading-normal">
            <span className="mr-1 text-foreground-variant">{t("qa.selectionPreview")}</span>
            <span className="text-foreground">{truncated}</span>
          </div>
        )}
        <div className="flex items-center gap-2 text-xs text-foreground">
          <span className="h-2 w-2 animate-[qa-pulse_1.2s_cubic-bezier(.16,1,.3,1)_infinite] rounded-full bg-destructive" />
          {t("qa.recordingHint", { recordHotkey: recordHotkey ?? "" })}
        </div>
        <LevelBar level={level ?? 0} />
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-center gap-2 text-xs text-foreground-variant">
        <SkeletonLine width="60%" />
      </div>
      <div className="text-xs font-medium text-foreground-variant">{t("qa.thinking")}</div>
    </div>
  );
}

function ErrorRow({
  message,
  t,
  recordHotkey,
}: {
  message: string;
  t: ReturnType<typeof useTranslation>["t"];
  recordHotkey: string;
}) {
  return (
    <div className="flex flex-col gap-1 rounded-[10px] border border-destructive/18 bg-destructive/6 px-3 py-2">
      <div className="text-[12.5px] leading-snug text-destructive">{message}</div>
      <div className="text-[11.5px] text-foreground-variant">{t("qa.errorRetryHint", { recordHotkey })}</div>
    </div>
  );
}

function StatusBar({
  status,
  t,
  recordHotkey,
}: {
  status: Status;
  t: ReturnType<typeof useTranslation>["t"];
  recordHotkey: string;
}) {
  let label = "";
  let dotClassName = "bg-transparent";
  switch (status) {
    case "idle":
      label = t("qa.statusIdle", { recordHotkey });
      dotClassName = "bg-foreground/18";
      break;
    case "recording":
      label = t("qa.statusRecording");
      dotClassName = "bg-destructive";
      break;
    case "thinking":
      label = t("qa.statusThinking");
      dotClassName = "bg-primary";
      break;
    case "error":
      label = t("qa.statusError");
      dotClassName = "bg-destructive";
      break;
  }
  return (
    <div className="flex h-7 shrink-0 items-center gap-2 border-t border-foreground/[0.06] bg-background/40 px-4">
      <span className={`h-[7px] w-[7px] shrink-0 rounded-full ${dotClassName}`} />
      <span className="text-[11.5px] font-medium text-foreground-variant">{label}</span>
    </div>
  );
}

function SkeletonLine({ width }: { width: string }) {
  return (
    <div
      className="h-2 animate-[qa-skeleton_1.4s_cubic-bezier(.16,1,.3,1)_infinite] rounded"
      style={{
        width,
        background:
          "linear-gradient(90deg, hsl(var(--foreground) / 0.06) 0%, hsl(var(--foreground) / 0.12) 50%, hsl(var(--foreground) / 0.06) 100%)",
        backgroundSize: "200% 100%",
      }}
    />
  );
}

function truncate(text: string, max: number): string {
  if (text.length <= max) return text;
  return `${text.slice(0, max)}…`;
}

// ── Styles ──────────────────────────────────────────────────────────────

const globalCss = `
@keyframes qa-skeleton {
  0%   { background-position: 200% 0; filter: blur(.2px); }
  50%  { filter: blur(0); }
  100% { background-position: -200% 0; filter: blur(.2px); }
}
@keyframes qa-pulse {
  0%, 100% { opacity: 1; filter: blur(0); transform: scale(1); }
  50%      { opacity: 0.35; filter: blur(.7px); transform: scale(.94); }
}
.qa-answer p        { margin: 0 0 6px; }
.qa-answer p:last-child { margin-bottom: 0; }
.qa-answer h1,
.qa-answer h2,
.qa-answer h3       { margin: 10px 0 5px; font-weight: 600; line-height: 1.35; }
.qa-answer h1       { font-size: 15px; }
.qa-answer h2       { font-size: 14px; }
.qa-answer h3       { font-size: 13px; }
.qa-answer ul,
.qa-answer ol       { margin: 0 0 6px; padding-left: 18px; }
.qa-answer li       { margin: 2px 0; }
.qa-answer code     { font-family: var(--font-mono); font-size: 12px;
                      padding: 1px 5px; border-radius: 4px;
                      background: hsl(var(--foreground) / 0.05); }
.qa-answer pre      { margin: 0 0 6px; padding: 8px 10px;
                      border-radius: 8px; background: hsl(var(--foreground) / 0.05);
                      overflow-x: auto; }
.qa-answer pre code { padding: 0; background: transparent; }
.qa-answer a        { color: hsl(var(--primary)); text-decoration: none; }
.qa-answer a:hover  { text-decoration: underline; }
.qa-answer blockquote { margin: 0 0 6px; padding: 4px 0 4px 8px;
                        border-left: 2px solid hsl(var(--foreground) / 0.15);
                        color: hsl(var(--foreground-variant)); }
.qa-answer hr       { border: 0; border-top: 0.5px solid hsl(var(--foreground) / 0.10);
                      margin: 8px 0; }
`;

if (typeof document !== "undefined" && !document.getElementById("qa-panel-style")) {
  const tag = document.createElement("style");
  tag.id = "qa-panel-style";
  tag.textContent = globalCss;
  document.head.appendChild(tag);
}
