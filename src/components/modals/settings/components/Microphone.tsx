import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { isTauri, startMicrophoneLevelMonitor, stopMicrophoneLevelMonitor } from "../../../../lib/ipc";
import type { MicrophoneDevice } from "../../../../lib/types";
import { Select, type SelectOption } from "../../ui/Select";
import { EVENT_MICROPHONE_LEVEL } from "../../../../constants/tauriEvents";

interface MicrophoneProps {
  devices: MicrophoneDevice[];
  /** Currently active device name; '' = system default. */
  selectedName: string;
  onSelect: (name: string) => void;
  /** Callback when dropdown opens — used to refresh device list. */
  onOpen?: () => void;
}

export function Microphone({ devices, selectedName, onSelect, onOpen }: MicrophoneProps) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [level, setLevel] = useState(0);

  // Monitor selected device level when dropdown is open; stop and reset on close.
  useEffect(() => {
    if (!open) {
      setLevel(0);
      return;
    }

    if (!isTauri) {
      // ponytail: mock level for dev mode outside Tauri
      const tick = window.setInterval(() => {
        setLevel(0.25 + Math.random() * 0.55);
      }, 120);
      return () => window.clearInterval(tick);
    }

    let cancelled = false;
    let unlisten: (() => void) | undefined;
    let timer: number | undefined;

    async function start() {
      try {
        const { listen } = await import("@tauri-apps/api/event");
        if (cancelled) return;
        const stopListening = await listen<{ level: number }>(EVENT_MICROPHONE_LEVEL, (event) => {
          setLevel(Math.max(0, Math.min(1, event.payload.level ?? 0)));
        });
        if (cancelled) {
          stopListening();
          return;
        }
        unlisten = stopListening;
        await startMicrophoneLevelMonitor(selectedName);
        // Cleanup may have run during await — stop the monitor we just started.
        if (cancelled) await stopMicrophoneLevelMonitor();
      } catch (err) {
        console.warn("[settings] microphone level monitor failed", err);
      }
    }

    timer = window.setTimeout(() => {
      void start();
    }, 140);
    return () => {
      cancelled = true;
      if (timer !== undefined) window.clearTimeout(timer);
      unlisten?.();
      unlisten = undefined;
      void stopMicrophoneLevelMonitor();
    };
  }, [open, selectedName]);

  // Selected item (default mic or specific device) has volume bar on right; Select appends checkmark after it.
  const options = useMemo<SelectOption[]>(() => {
    const meter = <LevelMeter level={level} />;
    return [
      {
        value: "",
        label: t("settings.recording.microphoneDefault"),
        trailing: selectedName === "" ? meter : undefined,
      },
      ...devices.map((device) => ({
        value: device.name,
        label: device.name,
        trailing: selectedName === device.name ? meter : undefined,
      })),
    ];
  }, [devices, level, selectedName, t]);

  return (
    <Select
      value={selectedName}
      onChange={onSelect}
      options={options}
      ariaLabel={t("settings.recording.microphoneLabel")}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) onOpen?.();
      }}
      triggerClassName="!rounded-sm w-full"
    />
  );
}

const LEVEL_BAR_WEIGHTS = [0.4, 0.7, 1, 0.7, 0.4] as const;

function LevelMeter({ level }: { level: number }) {
  const amplified = Math.min(1, level * 4.5);
  return (
    <span className="inline-flex items-center gap-2 shrink-0">
      {LEVEL_BAR_WEIGHTS.map((weight, index) => {
        const intensity = Math.min(1, amplified * (0.85 + weight * 0.35));
        const height = 4 + intensity * (10 * weight);
        return (
          <span
            key={index}
            className={`w-1 rounded-full ${intensity > 0.08 ? "bg-foreground" : "bg-foreground/20"}`}
            style={{
              height,
              opacity: 0.4 + intensity * 0.6,
              transition: "height 60ms linear, opacity 90ms ease, background 120ms ease",
            }}
          />
        );
      })}
    </span>
  );
}
