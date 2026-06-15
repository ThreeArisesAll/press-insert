import { type CSSProperties, type ReactNode } from "react";

export type OS = "mac" | "win";

export function detectOS(): OS {
  if (typeof navigator === "undefined") return "mac";
  const uaDataPlatform =
    (navigator as Navigator & { userAgentData?: { platform?: string } }).userAgentData?.platform ?? "";
  const hints = `${navigator.userAgent || ""} ${navigator.platform || ""} ${uaDataPlatform}`;
  if (/Mac|iPhone|iPad|iPod/.test(hints)) return "mac";
  if (/Windows|Win32|Win64/.test(hints)) return "win";
  return "mac";
}

const MAC_TITLEBAR_HEIGHT = 28;
const MAC_SYSTEM_CONTROLS_RESERVED_WIDTH = 76;
const WIN_CONSOLE_RADIUS = 10;

interface WindowChromeProps {
  os?: OS;
  title?: string;
  children: ReactNode;
  height?: number | string;
}

export function WindowChrome({ os = "mac", children, height = 800 }: WindowChromeProps) {
  // Windows: decorations:true means outer layer should not draw rounded corners/border/shadow/title bar,
  // to avoid overlap with the native window.
  const shellRadius = 0;
  const consoleRadius = os === "mac" ? 20 : WIN_CONSOLE_RADIUS;
  const titlebarHeight = os === "mac" ? MAC_TITLEBAR_HEIGHT : 0;

  return (
    <div
      className="pi-winchrome flex flex-col overflow-hidden border-none"
      style={
        {
          "--window-shell-radius": `${shellRadius}px`,
          "--window-console-radius": `${consoleRadius}px`,
          "--window-titlebar-height": `${titlebarHeight}px`,
          width: "100%",
          height,
          position: "relative",
          borderRadius: "var(--window-shell-radius)",
          background: `
            radial-gradient(120% 80% at 0% 0%, hsl(var(--background) / 0.55) 0%, hsl(var(--background) / 0) 60%),
            radial-gradient(100% 70% at 100% 100%, hsl(var(--primary) / 0.07) 0%, hsl(var(--primary) / 0) 55%),
            linear-gradient(180deg, hsl(var(--surface) / 0.92) 0%, hsl(var(--surface-variant) / 0.92) 100%)
          `,
          backdropFilter: "blur(var(--glass-blur-strong)) saturate(190%)",
          WebkitBackdropFilter: "blur(var(--glass-blur-strong)) saturate(190%)",
          animation: os === "win" ? undefined : "pi-window-enter 0.42s cubic-bezier(.16,1,.3,1) both",
          transition: "border-color 0.28s ease-out, backdrop-filter 0.28s ease-out",
          willChange: "opacity, transform, filter",
        } as CSSProperties
      }
    >
      {os === "mac" && (
        <div
          data-tauri-drag-region
          className="absolute top-0 right-0 z-50"
          style={{ left: MAC_SYSTEM_CONTROLS_RESERVED_WIDTH, height: MAC_TITLEBAR_HEIGHT }}
        />
      )}
      <div className="flex-1 min-h-0 flex relative">{children}</div>
    </div>
  );
}
