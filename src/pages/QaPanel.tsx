import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { getSettings, isTauri, qaWindowDismiss, qaWindowPin } from "../lib/ipc";
import type { QaChatMessage, QaStatePayload, UserPreferences } from "../lib/types";
import { getHotkeyBindingLabel } from "../lib/hotkey";
import { renderQaMarkdown, renderQaPlainText } from "../lib/qaMarkdown";
import { EVENT_PREFS_CHANGED } from "../constants/tauriEvents";

const SELECTION_PREVIEW_MAX = 60;

type Status = "idle" | "recording" | "thinking" | "error";

export function QaPanel() {
  const { t, i18n } = useTranslation();
  const [messages, setMessages] = useState<QaChatMessage[]>([]);
  const [status, setStatus] = useState<Status>("idle");
  const [errorMsg, setErrorMsg] = useState<string>("");
  const [selectionPreview, setSelectionPreview] = useState<string>("");
  const [pinned, setPinned] = useState(false);
  const [streamingAnswer, setStreamingAnswer] = useState<string>("");
  const [level, setLevel] = useState<number>(0);
  const [recordHotkeyLabel, setRecordHotkeyLabel] = useState<string>(() => i18n.t("hotkey.fallback"));
  const tRef = useRef(t);
  tRef.current = t;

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
        // ponytail: idle/answer and loading/thinking reset identically — fallthrough + shared resetTurn
        const resetTurn = () => {
          setSelectionPreview("");
          setErrorMsg("");
          setStreamingAnswer("");
          setLevel(0);
        };
        const stateHandle = await listen<QaStatePayload>("qa:state", (event) => {
          const p = event.payload;
          if (p.messages) setMessages(p.messages);
          switch (p.kind) {
            case "idle":
            case "answer":
              setStatus("idle");
              resetTurn();
              break;
            case "recording":
              setStatus("recording");
              setSelectionPreview(p.selection_preview ?? "");
              setErrorMsg("");
              setStreamingAnswer("");
              break;
            case "loading":
            case "thinking":
              setStatus("thinking");
              resetTurn();
              break;
            case "answer_delta":
              if (p.chunk) setStreamingAnswer((prev) => prev + p.chunk);
              break;
            case "error":
              setStatus("error");
              setErrorMsg(p.error ?? tRef.current("qa.error"));
              setStreamingAnswer("");
              setLevel(0);
              break;
          }
        });
        const dismissHandle = await listen<unknown>("qa:dismiss", () => {
          setPinned(false);
          void qaWindowDismiss();
        });
        const levelHandle = await listen<{ level: number }>("qa:level", (event) => {
          setLevel(event.payload.level ?? 0);
        });
        const prefsHandle = await listen<UserPreferences>(EVENT_PREFS_CHANGED, (event) => {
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

  const scrollRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
  }, [messages, status]);

  return (
    <div className="bg-background/80 hover:bg-background transition-colors duration-200 flex h-screen w-full flex-col overflow-hidden rounded-2xl border border-border/20 text-foreground">
      <Toolbar pinned={pinned} onTogglePin={onTogglePin} onClose={onClose} />
      <div ref={scrollRef} className="flex min-h-0 flex-1 flex-col gap-2 overflow-auto p-4">
        {messages.length === 0 && status === "idle" && <EmptyHint t={t} recordHotkey={recordHotkeyLabel} />}
        <MessageList messages={messages} />
        {status === "recording" && (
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

interface ToolbarProps {
  pinned: boolean;
  onTogglePin: () => void;
  onClose: () => void;
}

function Toolbar({ pinned, onTogglePin, onClose }: ToolbarProps) {
  const { t } = useTranslation();
  return (
    <div className="flex h-10 shrink-0 items-center gap-1.5 border-b border-border/20 px-4">
      <div data-tauri-drag-region className="h-full flex-1" />
      <IconBtn label={pinned ? t("qa.unpinTooltip") : t("qa.pinTooltip")} active={pinned} onClick={onTogglePin}>
        <svg
          width="13"
          height="13"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M12 17v5" />
          <path
            d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z"
            fill={pinned ? "currentColor" : "none"}
          />
        </svg>
      </IconBtn>
      <IconBtn label={t("qa.closeTooltip")} onClick={onClose}>
        <svg width="11" height="11" viewBox="0 0 11 11">
          <path d="M1.5 1.5l8 8M9.5 1.5l-8 8" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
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
      className={`inline-flex h-[22px] w-[22px] items-center justify-center rounded-full text-foreground hover:text-primary transition-colors duration-200 ${
        active ? "text-secondary" : ""
      }`}
    >
      {children}
    </button>
  );
}

function EmptyHint({ t, recordHotkey }: { t: ReturnType<typeof useTranslation>["t"]; recordHotkey: string }) {
  return (
    <div className="my-auto text-center p-4">
      <div className="mb-2 text-xs font-semibold text-foreground">{t("qa.emptyTitle", { recordHotkey })}</div>
      <div className="text-xs text-foreground-variant">{t("qa.emptyDesc", { recordHotkey })}</div>
    </div>
  );
}

function LevelBar({ level }: { level: number }) {
  const pct = Math.min(100, Math.max(0, level * 100));
  return (
    <div className="h-1 w-full overflow-hidden rounded-sm bg-foreground/20">
      <div className="h-full bg-primary transition-colors duration-200" style={{ width: `${pct}%` }} />
    </div>
  );
}

function MessageList({ messages }: { messages: QaChatMessage[] }) {
  return (
    <div className="flex flex-col gap-2">
      {messages.map((m, i) => (
        <MessageRow key={i} message={m} />
      ))}
    </div>
  );
}

function MessageRow({ message }: { message: QaChatMessage }) {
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
    const { selection, question } = splitFirstTurnUser(message.content);
    return (
      <div className="flex flex-col items-end gap-1.5">
        {selection && (
          <div className="max-w-[80%] rounded-sm border border-foreground/[0.06] bg-foreground/[0.04] px-2.5 py-1.5 text-[11.5px] italic text-foreground-variant">
            <span className="mr-1 text-foreground-variant">{"\u201C"}</span>
            {truncate(selection, 120)}
            <span className="ml-1 text-foreground-variant">{"\u201D"}</span>
          </div>
        )}
        <div className="max-w-[80%] rounded-lg rounded-br-1 bg-primary px-3 py-2 text-[13px] text-primary-foreground break-words">
          {question}
        </div>
      </div>
    );
  }
  return (
    <div
      className="qa-answer max-w-[92%] self-start rounded-lg rounded-bl-1 bg-foreground/[0.04] px-3 py-2 text-[13px] text-foreground break-words"
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
}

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
    <div className="flex flex-col items-start gap-1.5">
      <div
        className="qa-answer max-w-[92%] self-start rounded-lg rounded-bl-1 bg-foreground/[0.04] px-3 py-2 text-[13px] text-foreground break-words"
        dangerouslySetInnerHTML={{ __html: html }}
      />
      <span className="ml-3 inline-block h-3 w-1.5 animate-[qa-pulse_0.9s_cubic-bezier(.16,1,.3,1)_infinite] rounded-sm bg-primary" />
    </div>
  );
}

function splitFirstTurnUser(content: string): { selection: string; question: string } {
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
      <div className="flex flex-col gap-2">
        {truncated && (
          <div className="rounded-lg border border-foreground/[0.06] bg-foreground/[0.035] px-2.5 py-2 text-[11.5px]">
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
    <div className="flex flex-col gap-2">
      <div className="flex items-center gap-2 text-xs text-foreground-variant">
        <SkeletonLine width="60%" />
      </div>
      <div className="text-xs text-foreground-variant">{t("qa.thinking")}</div>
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
    <div className="flex flex-col gap-1.5 rounded-sm border border-destructive/18 bg-destructive/6 px-3 py-2">
      <div className="text-[12.5px] text-destructive">{message}</div>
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
      <span className="text-[11.5px] text-foreground-variant">{label}</span>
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
