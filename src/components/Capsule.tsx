import React, { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { detectOS, type OS } from "./WindowChrome";
import { getCapsuleHostMetrics, getCapsuleMessageLayout, getCapsulePillMetrics } from "../lib/capsuleLayout";
import { invokeOrMock, isTauri } from "../lib/ipc";
import { useThemeSync } from "../store";
import type { CapsulePayload, CapsuleState } from "../lib/types";

interface AudioBarsProps {
  level: number;
}

function AudioBars({ level }: AudioBarsProps) {
  const envelope = [0.55, 0.85, 1.0, 0.85, 0.55];
  const base = 2;
  const max = 24;
  const voice = Math.min(1, Math.max(0, level));
  const silenceGate = 0.012;
  const responseCeiling = 0.34;
  const gatedVoice = Math.min(1, Math.max(0, (voice - silenceGate) / (responseCeiling - silenceGate)));
  const easedVoice = gatedVoice * gatedVoice * (3 - 2 * gatedVoice);
  const visualVoice = Math.pow(easedVoice, 0.42);
  return (
    <div className="flex items-center justify-center gap-1 w-12" style={{ height: max }}>
      {envelope.map((env, i) => (
        <span
          key={i}
          className="inline-block w-1 rounded-full bg-foreground opacity-80"
          style={{
            height: base + (max - base) * visualVoice * env,
            transition: "height 0.2s cubic-bezier(0.2, 1, 0.35, 1), background-color 200ms ease",
          }}
        />
      ))}
    </div>
  );
}

interface CenterTextProps {
  os: OS;
  kind: "default" | "processing" | "error";
  text: string;
  color?: string;
}

function CenterText({ os, kind, text, color }: CenterTextProps) {
  const metrics = getCapsulePillMetrics(os);
  const layout = getCapsuleMessageLayout(os, kind);
  return (
    <span
      className={`w-full text-center overflow-hidden ${color === "text-destructive" ? "text-destructive" : "text-foreground-variant"}`}
      style={{
        fontSize: 12,
        fontWeight: 500,
        maxWidth: metrics.textWidth,
        minWidth: 0,
        lineHeight: layout.allowWrap ? 1.2 : 1,
        whiteSpace: layout.allowWrap ? "normal" : "nowrap",
        textOverflow: "ellipsis",
        display: "-webkit-box",
        WebkitBoxOrient: "vertical",
        WebkitLineClamp: layout.lineClamp,
        transition: "color 200ms ease",
      }}
    >
      {text}
    </span>
  );
}

interface CircleButtonProps {
  variant: "cancel" | "confirm";
  enabled: boolean;
  onClick: () => void;
}

function CircleButton({ variant, enabled, onClick }: CircleButtonProps) {
  const { t } = useTranslation();
  const isCancel = variant === "cancel";
  return (
    <button
      onClick={enabled ? onClick : undefined}
      onMouseDown={(event) => {
        event.preventDefault();
        event.stopPropagation();
      }}
      aria-label={isCancel ? t("common.cancel") : t("settings.shortcuts.confirm")}
      disabled={!enabled}
      className={`w-8 h-8 rounded-full inline-flex items-center justify-center shrink-0 p-0 text-foreground transition-colors duration-200 ${
        isCancel ? "bg-surface-variant" : "bg-surface"
      } ${enabled ? "opacity-100" : "opacity-40 cursor-not-allowed"}`}
    >
      {isCancel ?
        <svg width="11" height="11" viewBox="0 0 11 11">
          <path d="M1.5 1.5l8 8M9.5 1.5l-8 8" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
        </svg>
      : <svg width="13" height="13" viewBox="0 0 13 13">
          <path
            d="M2 6.5l3.2 3.5L11 3.5"
            stroke="currentColor"
            strokeWidth="1.7"
            fill="none"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      }
    </button>
  );
}

interface PillProps {
  os: OS;
  state: CapsuleState;
  level: number;
  insertedChars: number;
  message?: string;
  operating?: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}

function Pill({ os, state, level, insertedChars, message, operating, onCancel, onConfirm }: PillProps) {
  const { t } = useTranslation();
  const metrics = getCapsulePillMetrics(os);
  const processingLayout = getCapsuleMessageLayout(os, "processing");
  const cancelEnabled = state === "recording" || state === "transcribing" || state === "polishing";
  const confirmEnabled = state === "recording";

  const [shineFast, setShineFast] = useState(true);
  useEffect(() => {
    if (state === "transcribing" || state === "polishing") {
      setShineFast(true);
      const t = setTimeout(() => setShineFast(false), 2000);
      return () => clearTimeout(t);
    }
    setShineFast(true);
    return undefined;
  }, [state]);

  let center: React.JSX.Element;
  switch (state) {
    case "recording":
      center = <AudioBars level={level} />;
      break;
    case "transcribing":
    case "polishing":
      center = (
        <div
          className="flex items-center w-full justify-center px-1"
          style={{ maxWidth: metrics.textWidth, minWidth: 0, animation: "cap-state-enter 200ms ease-out both" }}
        >
          <span
            className="text-foreground min-w-0 text-center overflow-hidden"
            style={{
              fontSize: 17,
              fontWeight: 600,
              letterSpacing: 0.3,
              paddingBlock: 1,
              backgroundImage:
                "linear-gradient(100deg, hsl(var(--foreground)) 0%, hsl(var(--foreground)) 35%, hsl(var(--primary)) 50%, hsl(var(--foreground)) 65%, hsl(var(--foreground)) 100%)",
              backgroundSize: "220% auto",
              WebkitBackgroundClip: "text",
              backgroundClip: "text",
              WebkitTextFillColor: "transparent",
              animation: `cap-shine ${shineFast ? "0.9s" : "2.4s"} linear infinite`,
              lineHeight: processingLayout.allowWrap ? 1.3 : 1.25,
              whiteSpace: processingLayout.allowWrap ? "normal" : "nowrap",
              textOverflow: "ellipsis",
              display: "-webkit-box",
              WebkitBoxOrient: "vertical",
              WebkitLineClamp: processingLayout.lineClamp,
            }}
          >
            {t(operating ? "capsule.using" : "capsule.thinking")}
          </span>
        </div>
      );
      break;
    case "done":
      center = <CenterText os={os} kind="default" text={message || t("capsule.inserted", { count: insertedChars })} />;
      break;
    case "cancelled":
      center = <CenterText os={os} kind="default" text={t("capsule.cancelled")} />;
      break;
    case "error":
      center = <CenterText os={os} kind="error" text={message || t("capsule.error")} color="text-destructive" />;
      break;
    default:
      center = <AudioBars level={0} />;
  }

  const ambient = state === "recording" ? Math.min(1, Math.max(0, level)) : 0;
  const scale = os === "win" ? 1 : 1 + ambient * 0.018;

  return (
    <div
      className="inline-flex items-center justify-between gap-1 p-2 rounded-full border border-border/20 text-foreground"
      style={{
        width: metrics.width,
        height: metrics.height,
        boxSizing: metrics.boxSizing,
        background: "hsl(var(--background))",
        transform: `scale(${scale.toFixed(4)})`,
        transformOrigin: "center",
        transition: "transform 0.2s ease-out, background-color 200ms ease, color 200ms ease, border-color 200ms ease",
      }}
    >
      <CircleButton variant="cancel" enabled={cancelEnabled} onClick={onCancel} />
      <div className="flex-1 min-w-0 flex items-center justify-center">{center}</div>
      <CircleButton variant="confirm" enabled={confirmEnabled} onClick={onConfirm} />
    </div>
  );
}

const EXIT_ANIM_MS = 200;
let capsuleStateFirstLogged = false;

const INITIAL_VISIBLE_STATE: CapsuleState = isTauri ? "idle" : "recording";

export function Capsule() {
  useThemeSync();
  const { t } = useTranslation();
  const os = detectOS();
  const metrics = getCapsulePillMetrics(os);
  const [state, setState] = useState<CapsuleState>(INITIAL_VISIBLE_STATE);
  const [level, setLevel] = useState<number>(isTauri ? 0 : 0.6);
  const [insertedChars, setInsertedChars] = useState<number>(0);
  const [message, setMessage] = useState<string | undefined>();
  const [translation, setTranslation] = useState<boolean>(false);
  const [operating, setOperating] = useState<boolean>(false);
  const [leaving, setLeaving] = useState<boolean>(false);
  const [lastVisibleState, setLastVisibleState] = useState<CapsuleState>(INITIAL_VISIBLE_STATE);
  const hostMetrics = getCapsuleHostMetrics(os, translation);

  useEffect(() => {
    if (!isTauri) return;
    let unlisten: (() => void) | undefined;
    let cancelled = false;
    (async () => {
      const { listen } = await import("@tauri-apps/api/event");
      const handle = await listen<CapsulePayload>("capsule:state", (event) => {
        const p = event.payload;
        if (!capsuleStateFirstLogged) {
          capsuleStateFirstLogged = true;
          console.info("[capsule] first capsule:state received in webview, state=", p.state);
        }
        setState(p.state);
        setLevel(p.level ?? 0);
        setMessage(p.message ?? undefined);
        if (p.insertedChars != null) setInsertedChars(p.insertedChars);
        setTranslation(p.translation === true);
        setOperating(p.operating === true);
      });
      if (cancelled) handle();
      else unlisten = handle;
    })();
    return () => {
      cancelled = true;
      if (unlisten) unlisten();
    };
  }, []);

  useEffect(() => {
    if (state !== "idle") {
      if (leaving) setLeaving(false);
      setLastVisibleState(state);
      return undefined;
    }
    if (lastVisibleState === "idle") return undefined;
    setLeaving(true);
    const timer = setTimeout(() => {
      setLeaving(false);
      setLastVisibleState("idle");
    }, EXIT_ANIM_MS);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state]);

  const onCancel = () => {
    void invokeOrMock<void>("cancel_dictation", undefined, () => undefined);
  };

  const onConfirm = () => {
    void invokeOrMock<void>("stop_dictation", undefined, () => undefined);
  };

  if (state === "idle" && !leaving) {
    return <div className="w-0 h-0" />;
  }

  const renderedState: CapsuleState = state === "idle" ? lastVisibleState : state;

  return (
    <div
      className="w-full h-full relative flex items-center justify-center bg-transparent"
      style={{
        paddingLeft: hostMetrics.horizontalInset,
        paddingRight: hostMetrics.horizontalInset,
        boxSizing: hostMetrics.boxSizing,
        paddingTop: os === "win" ? Math.max(0, hostMetrics.height - metrics.height - hostMetrics.bottomInset) : 0,
        paddingBottom: os === "win" ? hostMetrics.bottomInset : 0,
        animation:
          leaving ?
            "capsule-out .2s cubic-bezier(.55,.06,.68,.19) forwards"
          : "capsule-in .2s cubic-bezier(.34,1.56,.64,1) both",
        transformOrigin: "center",
        willChange: "transform, opacity",
      }}
    >
      {/* Translation badge */}
      <div
        className="absolute left-1/2 pointer-events-none"
        style={{
          bottom:
            os === "win" ?
              `${hostMetrics.bottomInset + metrics.height + hostMetrics.badgeGap}px`
            : "calc(50% + 21px + 8px)",
          transform: "translateX(-50%)",
        }}
      >
        <div
          className={`inline-flex items-center gap-[5px] px-2.5 py-[3px] rounded-full text-[10.5px] font-semibold text-primary whitespace-nowrap border border-primary/25 ${
            translation ? "opacity-100 translate-y-0 scale-100" : "opacity-0 translate-y-[40px] scale-[0.88]"
          }`}
          style={{
            background: "hsl(var(--background) / 0.78)",
            backdropFilter: "blur(20px) saturate(180%)",
            WebkitBackdropFilter: "blur(20px) saturate(180%)",
            letterSpacing: "0.02em",
            transformOrigin: "center bottom",
            transition:
              "opacity .24s ease-out, transform .34s cubic-bezier(.2,.9,.3,1.1), background-color 200ms ease, color 200ms ease, border-color 200ms ease",
            willChange: "opacity, transform",
          }}
        >
          <span className="w-[5px] h-[5px] rounded-full bg-primary transition-colors duration-200" />
          {t("capsule.translating")}
        </div>
      </div>
      <Pill
        os={os}
        state={renderedState}
        level={leaving ? 0 : level}
        insertedChars={insertedChars}
        message={message}
        operating={operating}
        onCancel={onCancel}
        onConfirm={onConfirm}
      />
      <style>{`
        @keyframes capsule-in {
          from { opacity: 0; transform: scale(0.75) translateY(8px); }
          to   { opacity: 1; transform: scale(1)   translateY(0); }
        }
        @keyframes capsule-out {
          from { opacity: 1; transform: scaleX(1)   translateY(0); }
          to   { opacity: 0; transform: scaleX(0.2) translateY(8px); }
        }
        @keyframes cap-shine {
          0%   { background-position: 200% center; }
          100% { background-position: -200% center; }
        }
        @keyframes cap-state-enter {
          from { opacity: 0; transform: translateY(2px); }
          to   { opacity: 1; transform: translateY(0); }
        }
      `}</style>
    </div>
  );
}
