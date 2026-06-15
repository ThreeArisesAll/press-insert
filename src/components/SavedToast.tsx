import { AnimatePresence, motion } from "framer-motion";
import type { CSSProperties } from "react";
import { useEffect, useState } from "react";

export type SaveToastState = "idle" | "saving" | "saved" | "failed";

// Toast entry/exit direction — always "from where it came, back to where it came" (same direction for enter and exit).
//   'right': slides in from right, slides back to right — page-level toast (style pack / translation / selection highlight...).
//   'top': slides in from top, slides back to top — toast inside settings dialog.
export type ToastSlideFrom = "right" | "top";

interface SavedToastProps {
  saveState: SaveToastState;
  message: string;
  offsetStyle?: Pick<CSSProperties, "top" | "right" | "left" | "bottom" | "position">;
  slideFrom?: ToastSlideFrom;
}

export function SavedToast({ saveState, message, offsetStyle, slideFrom = "right" }: SavedToastProps) {
  // Maintains internal state so the notification can auto-dismiss itself (even if parent's timer is longer than 0.8s)
  const [internalVisible, setInternalVisible] = useState(false);

  useEffect(() => {
    if (saveState !== "idle") {
      setInternalVisible(true);
      // Per user request: auto-retract after ~0.8s after appearing
      const timer = window.setTimeout(() => setInternalVisible(false), 800);
      return () => window.clearTimeout(timer);
    }
    setInternalVisible(false);
  }, [saveState, message]);

  const failed = saveState === "failed";

  // Unified anchor to top-right — same area as "Style Market / Refresh / Import ZIP" page header buttons.
  // position:fixed anchors to viewport: both slide in/out hug the screen edge, won't create scrollbar in the page.
  // Settings dialog passes offsetStyle to override to absolute (anchor to top-right of dialog content area).
  const style: CSSProperties = {
    position: "fixed",
    top: 20,
    right: 28,
    ...offsetStyle,
    zIndex: 99999,
    padding: "4px 11px",
    borderRadius: 999,
    border: failed ? "0.5px solid hsl(var(--destructive) / 0.22)" : "0.5px solid hsl(var(--primary) / 0.16)",
    background: failed ? "hsl(var(--destructive) / 0.08)" : "hsl(var(--primary) / 0.08)",
    color: failed ? "hsl(var(--destructive))" : "hsl(var(--primary))",
    fontSize: 11.5,
    fontWeight: 600,
    lineHeight: 1.5,
    backdropFilter: "blur(12px) saturate(160%)",
    WebkitBackdropFilter: "blur(12px) saturate(160%)",
    pointerEvents: "none",
    whiteSpace: "nowrap",
    display: "flex",
    alignItems: "center",
    gap: 6,
  };

  // "Back where it came from": enter start == exit end, direction determined by slideFrom.
  // Both branches write full x/y — motion variant keeps complete axes, avoiding the other axis falling to implicit defaults.
  const offscreen = slideFrom === "top" ? { opacity: 0, x: 0, y: "-220%" } : { opacity: 0, x: "120%", y: 0 };

  return (
    <AnimatePresence>
      {internalVisible && (
        <motion.div
          role={failed ? "alert" : "status"}
          initial={{ ...offscreen, filter: "blur(8px)" }}
          animate={{ opacity: 1, x: 0, y: 0, filter: "blur(0px)" }}
          exit={{ ...offscreen, filter: "blur(4px)" }}
          transition={{ type: "spring", damping: 20, stiffness: 260 }}
          style={style}
        >
          {failed ? "⚠️" : "✓"} {message}
        </motion.div>
      )}
    </AnimatePresence>
  );
}
