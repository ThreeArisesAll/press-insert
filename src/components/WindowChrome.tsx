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
  // Windows: decorations:true 时外层不画圆角/边框/阴影/标题栏，避免与原生窗口重叠。
  const shellRadius = 0;
  const consoleRadius = os === "mac" ? 20 : WIN_CONSOLE_RADIUS;
  const titlebarHeight = os === "mac" ? MAC_TITLEBAR_HEIGHT : 0;

  // macOS / Windows 共用半透明玻璃 background + backdropFilter。
  // macOS: NSVisualEffectView 提供材质；Windows: Tauri apply_mica 提供 Mica。
  const background = `
    radial-gradient(120% 80% at 0% 0%, rgba(255,255,255,0.55) 0%, rgba(255,255,255,0) 60%),
    radial-gradient(100% 70% at 100% 100%, rgba(37,99,235,0.07) 0%, rgba(37,99,235,0) 55%),
    linear-gradient(180deg, rgba(245,245,247,0.92) 0%, rgba(232,232,236,0.92) 100%)
  `;

  return (
    <div
      className="pi-winchrome"
      style={
        {
          "--pi-window-shell-radius": `${shellRadius}px`,
          "--pi-window-console-radius": `${consoleRadius}px`,
          "--pi-window-titlebar-height": `${titlebarHeight}px`,
          width: "100%",
          height,
          position: "relative",
          borderRadius: "var(--pi-window-shell-radius)",
          boxShadow: os === "win" ? "none" : "var(--pi-shadow-xl)",
          overflow: "hidden",
          display: "flex",
          flexDirection: "column",
          border: "none",
          background: background,
          backdropFilter: "blur(var(--pi-glass-blur-strong)) saturate(190%)",
          WebkitBackdropFilter: "blur(var(--pi-glass-blur-strong)) saturate(190%)",
          animation: os === "win" ? undefined : "pi-window-enter 0.42s var(--pi-motion-spring) both",
          transition:
            "box-shadow 0.28s var(--pi-motion-soft), border-color 0.28s var(--pi-motion-soft), backdrop-filter 0.28s var(--pi-motion-soft)",
          willChange: "opacity, transform, filter",
        } as CSSProperties
      }
    >
      {os === "mac" && (
        <div
          data-tauri-drag-region
          style={{
            position: "absolute",
            top: 0,
            left: MAC_SYSTEM_CONTROLS_RESERVED_WIDTH,
            right: 0,
            height: MAC_TITLEBAR_HEIGHT,
            zIndex: 50,
          }}
        />
      )}
      <div style={{ flex: 1, minHeight: 0, display: "flex", position: "relative" }}>{children}</div>
    </div>
  );
}
