// Microphone selection — reuses SelectLite "official style" dropdown: click to open mic list,
// selected item shows real-time volume bar to the right of the checkmark. When dropdown is open,
// monitor the selected device's level.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { isTauri, startMicrophoneLevelMonitor, stopMicrophoneLevelMonitor } from "../../../../lib/ipc";
import type { MicrophoneDevice } from "../../../../lib/types";
import { SelectLite, type SelectOption } from "../../../../components/ui/SelectLite";

interface MicrophoneSelectProps {
  devices: MicrophoneDevice[];
  /** Currently active device name; '' = system default. */
  selectedName: string;
  onSelect: (name: string) => void;
  /** Callback when dropdown opens — used to refresh device list. */
  onOpen?: () => void;
}

export function MicrophoneSelect({ devices, selectedName, onSelect, onOpen }: MicrophoneSelectProps) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [level, setLevel] = useState(0);
  // Serialize start/stop — avoid listener state misalignment with Rust side on rapid open/close.
  const monitorQueueRef = useRef<Promise<void>>(Promise.resolve());

  const enqueueMonitorTask = useCallback((task: () => Promise<void>) => {
    const next = monitorQueueRef.current.catch(() => undefined).then(task);
    monitorQueueRef.current = next.catch(() => undefined);
    return next;
  }, []);

  // Monitor selected device level when dropdown is open; stop and reset on close.
  useEffect(() => {
    if (!open) {
      setLevel(0);
      return;
    }
    let unlisten: (() => void) | undefined;
    let cancelled = false;
    let timer: number | undefined;

    async function start() {
      await enqueueMonitorTask(async () => {
        try {
          if (isTauri) {
            const { listen } = await import("@tauri-apps/api/event");
            if (cancelled) return;
            const stopListening = await listen<{ level: number }>("microphone:level", (event) => {
              setLevel(Math.max(0, Math.min(1, event.payload.level ?? 0)));
            });
            if (cancelled) {
              stopListening();
              return;
            }
            unlisten = stopListening;
            await startMicrophoneLevelMonitor(selectedName);
            if (cancelled) {
              unlisten?.();
              unlisten = undefined;
              await stopMicrophoneLevelMonitor();
            }
          } else {
            const tick = window.setInterval(() => {
              setLevel(0.25 + Math.random() * 0.55);
            }, 120);
            if (cancelled) {
              window.clearInterval(tick);
              return;
            }
            unlisten = () => window.clearInterval(tick);
          }
        } catch (err) {
          console.warn("[settings] microphone level monitor failed", err);
        }
      });
    }

    timer = window.setTimeout(() => {
      void start();
    }, 140);
    return () => {
      cancelled = true;
      if (timer !== undefined) window.clearTimeout(timer);
      void enqueueMonitorTask(async () => {
        unlisten?.();
        unlisten = undefined;
        await stopMicrophoneLevelMonitor();
      });
    };
  }, [enqueueMonitorTask, open, selectedName]);

  // Selected item (default mic or specific device) has volume bar on right; SelectLite appends checkmark after it.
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
    <SelectLite
      value={selectedName}
      onChange={onSelect}
      options={options}
      ariaLabel={t("settings.recording.microphoneLabel")}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) onOpen?.();
      }}
      triggerClassName="!h-8 !rounded-sm !border-border/40 !bg-surface-variant !text-xs"
      style={{ width: 200, maxWidth: 200, minWidth: 0 }}
    />
  );
}

function LevelMeter({ level }: { level: number }) {
  const amplified = Math.min(1, Math.max(0, level * 4.5));
  const bars = [0.4, 0.7, 1, 0.7, 0.4];
  return (
    <span className="inline-flex items-center gap-[3px] h-[14px] shrink-0">
      {bars.map((weight, index) => {
        const intensity = Math.min(1, amplified * (0.85 + weight * 0.35));
        const height = 4 + intensity * (10 * weight);
        return (
          <span
            key={`${weight}-${index}`}
            className={`w-[3px] rounded-full ${intensity > 0.08 ? "bg-primary" : "bg-foreground/14"}`}
            style={{
              height,
              opacity: 0.4 + intensity * 0.6,
              transition: "height 70ms linear, opacity 90ms ease, background 120ms ease",
            }}
          />
        );
      })}
    </span>
  );
}
