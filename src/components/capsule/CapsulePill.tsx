import React, { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { detectOS, type OS } from "../../lib/detectOS";
import { getCapsuleMessageLayout, getCapsulePillMetrics } from "../../lib/capsuleLayout";
import type { CapsuleState } from "../../lib/types";

// ── AudioBars ──────────────────────────────────────────────────────────

interface AudioBarsProps {
  level: number;
}

export function AudioBars({ level }: AudioBarsProps) {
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
    <div className="flex items-center justify-center gap-1.5 w-12" style={{ height: max }}>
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

// ── CenterText ─────────────────────────────────────────────────────────

interface CenterTextProps {
  os: OS;
  kind: "default" | "processing" | "error";
  text: string;
  color?: string;
}

export function CenterText({ os, kind, text, color }: CenterTextProps) {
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
        lineHeight: layout.allowWrap ? 1.5 : 1,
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

// ── CircleButton ───────────────────────────────────────────────────────

interface CircleButtonProps {
  variant: "cancel" | "confirm";
  enabled: boolean;
  onClick: () => void;
}

export function CircleButton({ variant, enabled, onClick }: CircleButtonProps) {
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

// ── Pill ───────────────────────────────────────────────────────────────

export interface PillProps {
  os?: OS;
  state: CapsuleState;
  level: number;
  insertedChars: number;
  message?: string;
  operating?: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}

export function Pill({ os, state, level, insertedChars, message, operating, onCancel, onConfirm }: PillProps) {
  const { t } = useTranslation();
  const resolvedOs: OS = os ?? detectOS();
  const metrics = getCapsulePillMetrics(resolvedOs);
  const processingLayout = getCapsuleMessageLayout(resolvedOs, "processing");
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
              lineHeight: processingLayout.allowWrap ? 1.5 : 1,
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
      center = (
        <CenterText os={resolvedOs} kind="default" text={message || t("capsule.inserted", { count: insertedChars })} />
      );
      break;
    case "cancelled":
      center = <CenterText os={resolvedOs} kind="default" text={t("capsule.cancelled")} />;
      break;
    case "error":
      center = (
        <CenterText os={resolvedOs} kind="error" text={message || t("capsule.error")} color="text-destructive" />
      );
      break;
    default:
      center = <AudioBars level={0} />;
  }

  const ambient = state === "recording" ? Math.min(1, Math.max(0, level)) : 0;
  const scale = resolvedOs === "win" ? 1 : 1 + ambient * 0.018;

  return (
    <div
      className="inline-flex items-center justify-between gap-1.5 p-2 rounded-full border border-border/20 text-foreground"
      style={{
        width: metrics.width,
        height: metrics.height,
        boxSizing: "border-box",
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
