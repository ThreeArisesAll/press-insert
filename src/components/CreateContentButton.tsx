import React, { useEffect, useState } from "react";
import { Tooltip } from "./Tooltip";
import { Plus } from "./Icon";
import { useI18n } from "../i18n";
import { invokeOrMock, isTauri } from "../api";
import type { CapsulePayload, CapsuleState } from "../lib/types";
import { Pill } from "./capsule/CapsulePill";

interface CreateContentButtonProps {
  isVisible: boolean;
  onCreateContent: () => void;
}

// Half-flip duration: the element shrinks to scaleY(0) in this time, then content
// swaps and expands back to scaleY(1). Total flip visual = 2 × this value.
// Uses scaleY instead of 3D rotateX because backface-visibility is unreliable in
// Tauri's WebView (nested stacking contexts from Tooltip's span wrapper bypass it).
const HALF_FLIP_MS = 200;

export const CreateContentButton: React.FC<CreateContentButtonProps> = ({ isVisible, onCreateContent }) => {
  const { t } = useI18n();

  // ── Inline capsule state (mirrors capsule:state events emitted to "main") ──
  const [capsuleState, setCapsuleState] = useState<CapsuleState>("idle");
  const [level, setLevel] = useState(0);
  const [message, setMessage] = useState<string | undefined>();
  const [insertedChars, setInsertedChars] = useState(0);
  const [operating, setOperating] = useState(false);

  // ── Main window focus tracking ──
  // When the main window is the active (focused) window and a recording is in progress,
  // the CreateContentButton flips into an inline recording capsule instead of showing
  // the standalone capsule window (suppressed on the backend side).
  const [isMainWindowFocused, setIsMainWindowFocused] = useState(() =>
    typeof document !== "undefined" ? document.hasFocus() : true,
  );

  // ── Flip animation state ──
  // showPill tracks which face is currently rendered (swapped at the flat mid-point).
  // scaleY drives the flip: 1 → 0 (shrink) → swap content → 1 (expand).
  const [showPill, setShowPill] = useState(false);
  const [scaleY, setScaleY] = useState(1);

  useEffect(() => {
    if (!isTauri) return;
    let unlisten: (() => void) | undefined;
    let cancelled = false;
    (async () => {
      const { listen } = await import("@tauri-apps/api/event");
      const handle = await listen<CapsulePayload>("capsule:state", (event) => {
        const p = event.payload;
        setCapsuleState(p.state);
        setLevel(p.level ?? 0);
        setMessage(p.message ?? undefined);
        if (p.insertedChars != null) setInsertedChars(p.insertedChars);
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
    const onFocus = () => setIsMainWindowFocused(true);
    const onBlur = () => setIsMainWindowFocused(false);
    window.addEventListener("focus", onFocus);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("focus", onFocus);
      window.removeEventListener("blur", onBlur);
    };
  }, []);

  // Flip to inline capsule only when:
  // 1. The main window is focused (user is looking at PressInsert)
  // 2. The capsule is in an active state (not idle)
  // When the main window loses focus mid-recording, the standalone capsule window takes over
  // (backend re-enables it), and this button flips back to the Plus button.
  const showInlineCapsule = isMainWindowFocused && capsuleState !== "idle";

  // Drive the two-phase flip: shrink → swap content → expand.
  useEffect(() => {
    if (showInlineCapsule === showPill) return;
    setScaleY(0);
    const timer = setTimeout(() => {
      setShowPill(showInlineCapsule);
      setScaleY(1);
    }, HALF_FLIP_MS);
    return () => clearTimeout(timer);
  }, [showInlineCapsule, showPill]);

  if (!isVisible) {
    return null;
  }

  const onCancel = () => {
    void invokeOrMock<void>("cancel_dictation", undefined, () => undefined);
  };
  const onConfirm = () => {
    void invokeOrMock<void>("stop_dictation", undefined, () => undefined);
  };

  return (
    <div
      className="absolute bottom-8 left-1/2 -translate-x-1/2 z-20 flex items-center justify-center"
      style={{ width: 64, height: 64 }}
    >
      <div
        style={{
          transform: `scaleY(${scaleY})`,
          transformOrigin: "center",
          transition: `transform ${HALF_FLIP_MS}ms cubic-bezier(0.4, 0, 0.2, 1)`,
        }}
      >
        {showPill ?
          <Pill
            state={capsuleState}
            level={level}
            insertedChars={insertedChars}
            message={message}
            operating={operating}
            onCancel={onCancel}
            onConfirm={onConfirm}
          />
        : <Tooltip content={t("tooltip.createContent")} placement="top">
            <button
              id="desktop-e2e-create-content"
              type="button"
              onClick={onCreateContent}
              className="flex items-center justify-center w-16 h-16 bg-surface-variant/60 backdrop-blur-[2px] text-foreground rounded-full border border-border/20 hover:bg-primary hover:text-background transition-colors duration-200 perfect-flat"
              aria-label={t("tooltip.createContent")}
            >
              <Plus className="w-8 h-8" />
            </button>
          </Tooltip>
        }
      </div>
    </div>
  );
};
