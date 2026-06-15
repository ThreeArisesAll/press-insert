// Overview.tsx — Real metrics, derived from listHistory + getCredentials.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Icon } from "../components/Icon";
import { formatComboLabel } from "../lib/hotkey";
import { getCredentials, listHistory } from "../lib/ipc";
import type { CredentialsStatus, DictationSession, PolishMode } from "../lib/types";
import { useHotkeySettings } from "../state/HotkeySettingsContext";
import { Btn, Card, PageHeader, Pill } from "./Atoms";

function useModeLabels(): Record<PolishMode, string> {
  const { t } = useTranslation();
  return {
    raw: t("style.modes.raw.name"),
    light: t("style.modes.light.name"),
    structured: t("style.modes.structured.name"),
    formal: t("style.modes.formal.name"),
  };
}

interface OverviewProps {
  onOpenHistory?: () => void;
  hideHeader?: boolean;
}

const ASR_NAME_KEY_BY_ID: Record<string, string> = {
  volcengine: "asrVolcengine",
  bailian: "asrBailian",
  siliconflow: "asrSiliconflow",
  zhipu: "asrZhipu",
  groq: "asrGroq",
  whisper: "asrWhisper",
  openrouter: "asrOpenrouter",
  "xiaomi-mimo-asr": "asrXiaomiMimo",
  "foundry-local-whisper": "asrFoundryLocalWhisper",
  "sherpa-onnx-local": "asrSherpaOnnxLocal",
};

const LLM_NAME_KEY_BY_ID: Record<string, string> = {
  ark: "ark",
  deepseek: "deepseek",
  siliconflow: "siliconflow",
  openai: "openai",
  codex_oauth: "codexOAuth",
  mimo: "mimo",
  cometapi: "cometapi",
  openrouterFree: "openrouterFree",
  alibabaCoding: "alibabaCoding",
  codingPlanX: "codingPlanX",
  custom: "custom",
};

export function Overview({ onOpenHistory, hideHeader }: OverviewProps) {
  const { t } = useTranslation();
  const modeLabel = useModeLabels();
  const [history, setHistory] = useState<DictationSession[]>([]);
  const [historyError, setHistoryError] = useState(false);
  const [credsError, setCredsError] = useState(false);
  const [creds, setCreds] = useState<CredentialsStatus>({
    activeAsrProvider: "volcengine",
    activeLlmProvider: "ark",
    asrConfigured: false,
    llmConfigured: false,
    volcengineConfigured: false,
    arkConfigured: false,
  });
  const { prefs } = useHotkeySettings();
  const credentialsRequestSeq = useRef(0);

  const refreshHistory = useCallback(() => {
    setHistoryError(false);
    listHistory()
      .then(setHistory)
      .catch((error) => {
        console.error("[overview] failed to load history", error);
        setHistoryError(true);
      });
  }, []);

  const refreshCredentials = useCallback(() => {
    const requestSeq = credentialsRequestSeq.current + 1;
    credentialsRequestSeq.current = requestSeq;
    setCredsError(false);
    getCredentials()
      .then((status) => {
        if (requestSeq !== credentialsRequestSeq.current) return;
        setCreds(status);
        setCredsError(false);
      })
      .catch((error) => {
        if (requestSeq !== credentialsRequestSeq.current) return;
        console.error("[overview] failed to load credentials status", error);
        setCredsError(true);
      });
  }, []);

  useEffect(() => {
    refreshHistory();
  }, [refreshHistory]);

  useEffect(() => {
    refreshCredentials();
  }, [refreshCredentials, prefs?.activeAsrProvider, prefs?.activeLlmProvider]);

  // Re-fetch state after credentials are saved (issue #532 / #573: filling/updating credentials in Settings
  // without switching providers doesn't trigger the useEffect above, leaving the overview page status still at "not configured").
  // Reuses refreshCredentials() to include credentialsRequestSeq to prevent race conditions.
  useEffect(() => {
    let cancelled = false;
    let unlisten: (() => void) | undefined;
    (async () => {
      try {
        const { listen } = await import("@tauri-apps/api/event");
        const handle = await listen("credentials:changed", () => {
          if (cancelled) return;
          refreshCredentials();
        });
        if (cancelled) {
          handle();
        } else {
          unlisten = handle;
        }
      } catch {
        // browser dev mock — no Tauri event bridge
      }
    })();
    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, [refreshCredentials]);

  const metrics = useMemo(() => {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const todays = history.filter((s) => new Date(s.createdAt) >= today);
    const charsToday = todays.reduce((acc, s) => acc + s.finalText.length, 0);
    const segmentsToday = todays.length;
    const totalDurationMs = todays.reduce((acc, s) => acc + (s.durationMs ?? 0), 0);
    const avgLatencyMs = segmentsToday > 0 ? totalDurationMs / segmentsToday : 0;
    return { charsToday, segmentsToday, totalDurationMs, avgLatencyMs };
  }, [history]);

  // Weekly: count per day for the past 7 days
  const weekly = useMemo(() => {
    const buckets = Array(7).fill(0);
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    history.forEach((s) => {
      const d = new Date(s.createdAt);
      const diff = Math.floor((today.getTime() - d.setHours(0, 0, 0, 0)) / 86400000);
      if (diff >= 0 && diff < 7) {
        buckets[6 - diff] += 1;
      }
    });
    return buckets;
  }, [history]);

  const asrProviderId = creds.activeAsrProvider || "volcengine";
  const llmProviderId = creds.activeLlmProvider || "ark";
  const asrNameKey = ASR_NAME_KEY_BY_ID[asrProviderId];
  const llmNameKey = LLM_NAME_KEY_BY_ID[llmProviderId];
  const asrProviderName = asrNameKey ? t(`settings.providers.presets.${asrNameKey}`) : asrProviderId;
  const llmProviderName = llmNameKey ? t(`settings.providers.presets.${llmNameKey}`) : llmProviderId;

  return (
    <>
      {!hideHeader && <PageHeader title={t("overview.title")} />}

      <div className="grid grid-cols-2 gap-3 mb-[18px]">
        <ProviderCard
          kind={t("overview.asrKind")}
          name={asrProviderName}
          subname={asrProviderId}
          status={
            credsError ? "error"
            : creds.asrConfigured ?
              "configured"
            : "notConfigured"
          }
        />
        <ProviderCard
          kind={t("overview.llmKind")}
          name={llmProviderName}
          subname={llmProviderId}
          status={
            credsError ? "error"
            : creds.llmConfigured ?
              "configured"
            : "notConfigured"
          }
        />
      </div>

      <div className="grid grid-cols-4 gap-3 mb-[18px]">
        <Metric
          icon="hash"
          label={t("overview.metricChars")}
          value={historyError ? "—" : metrics.charsToday.toLocaleString()}
          trend={
            historyError ?
              t("overview.historyLoadError")
            : t("overview.metricSegments", { count: metrics.segmentsToday })
          }
        />
        <Metric
          icon="mic"
          label={t("overview.metricDuration")}
          value={historyError ? "—" : formatDuration(metrics.totalDurationMs, t)}
          trend={historyError ? t("overview.historyLoadError") : ""}
        />
        <Metric
          icon="clock"
          label={t("overview.metricAvg")}
          value={historyError ? "—" : formatDuration(metrics.avgLatencyMs, t)}
          trend={
            historyError ? t("overview.historyLoadError")
            : metrics.segmentsToday > 0 ?
              t("overview.metricAvgTrend")
            : t("overview.metricNoData")
          }
        />
        <Metric
          icon="bolt"
          label={t("overview.metricTotal")}
          value={historyError ? "—" : String(history.length)}
          trend={historyError ? t("overview.historyLoadError") : t("overview.metricTotalTrend")}
          accent
        />
      </div>

      {/* Bottom row = flex:1 to fill remaining height (parent wrapper is display:flex/column).
          Only "Recent Recognitions" allows internal scrolling; other cards use natural height without breaking bottom rounded corners.
          issue #243 follow-up: removed outer overflow, fixed visual issue of bottom corners being cropped. */}
      <div className="grid grid-cols-[1fr_1.4fr] gap-3 flex-1 min-h-0">
        <Card padding={18} className="flex flex-col min-h-0">
          <div className="flex items-center justify-between mb-3.5">
            <span className="text-xs font-semibold text-foreground">{t("overview.weekTitle")}</span>
            <span className="text-[11px] text-foreground-variant">{t("overview.weekUnit")}</span>
          </div>
          {historyError ?
            <div className="h-25 flex items-center justify-center text-center text-xs text-foreground-variant">
              {t("overview.historyLoadError")}
            </div>
          : <WeekChart data={weekly} />}
          <div className="flex justify-between text-[10px] text-foreground-variant mt-2">
            {weekDayLabels(t("overview.weekDays", { returnObjects: true }) as string[]).map((d, i) => (
              <span key={i}>{d}</span>
            ))}
          </div>
        </Card>

        <Card padding={0} className="flex flex-col min-h-0 overflow-hidden">
          <div className="px-[18px] py-3.5 border-b border-border flex items-center justify-between shrink-0">
            <span className="text-xs font-semibold text-foreground">{t("overview.recentTitle")}</span>
            <Btn size="sm" variant="ghost" onClick={onOpenHistory}>
              {t("overview.recentAll")}
            </Btn>
          </div>
          <div className="pi-thinscroll flex-1 min-h-0 overflow-auto">
            {historyError ?
              <div className="p-6 text-center text-xs text-foreground-variant flex flex-col items-center gap-2.5">
                <span>{t("overview.recentLoadFailed")}</span>
                <Btn size="sm" variant="ghost" onClick={refreshHistory}>
                  {t("overview.historyRetry")}
                </Btn>
              </div>
            : <>
                {history.length === 0 && (
                  <div className="p-6 text-center text-xs text-foreground-variant">
                    {t("overview.recentEmpty", { trigger: prefs ? formatComboLabel(prefs.dictationHotkey) : "" })}
                  </div>
                )}
                {history.slice(0, 5).map((s) => (
                  <RecentRow key={s.id} session={s} modeLabel={modeLabel} />
                ))}
              </>
            }
          </div>
        </Card>
      </div>
    </>
  );
}

interface ProviderCardProps {
  kind: string;
  name: string;
  subname: string;
  status: "configured" | "notConfigured" | "error";
}

function ProviderCard({ kind, name, subname, status }: ProviderCardProps) {
  const { t } = useTranslation();
  // ASR cards use mic icon, others use sparkle — comparing translations would change with language,
  // so we use a locale-independent literal comparison instead.
  const isAsr = kind === t("overview.asrKind");
  return (
    <Card padding={16} className="flex items-center gap-3.5">
      <div className="w-[38px] h-[38px] rounded-[10px] bg-primary/15 text-primary flex items-center justify-center">
        <Icon name={isAsr ? "mic" : "sparkle"} size={18} />
      </div>
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2 mb-0.5">
          <span className="text-[11px] text-foreground-variant font-semibold tracking-[.06em] uppercase">{kind}</span>
          {status === "configured" && (
            <Pill tone="ok" size="sm">
              <span className="w-[5px] h-[5px] rounded-full bg-green-500" />
              {t("overview.statusConfigured")}
            </Pill>
          )}
          {status === "notConfigured" && (
            <Pill tone="outline" size="sm">
              {t("overview.statusNotConfigured")}
            </Pill>
          )}
          {status === "error" && (
            <Pill
              tone="outline"
              size="sm"
              style={{ color: "hsl(var(--destructive))", borderColor: "hsl(var(--destructive) / 0.24)" }}
            >
              {t("overview.statusUnknown")}
            </Pill>
          )}
        </div>
        <div className="text-sm font-semibold text-foreground">{name}</div>
        <div
          className={`text-[11.5px] mt-px ${status === "error" ? "text-destructive" : "text-foreground-variant font-mono"}`}
        >
          {status === "error" ? t("overview.credentialsLoadError") : subname}
        </div>
      </div>
    </Card>
  );
}

interface MetricProps {
  icon: string;
  label: string;
  value: string;
  trend: string;
  accent?: boolean;
}

function Metric({ icon, label, value, trend, accent }: MetricProps) {
  return (
    <Card padding={16}>
      <div className="flex items-center gap-1.5 mb-2 text-foreground-variant">
        <Icon name={icon} size={13} />
        <span className="text-[11.5px]">{label}</span>
      </div>
      <div
        className={`text-[26px] font-semibold tracking-tight leading-tight ${accent ? "text-primary" : "text-foreground"}`}
      >
        {value}
      </div>
      <div className="text-[11px] text-foreground-variant mt-1.5">{trend || "\u00A0"}</div>
    </Card>
  );
}

function WeekChart({ data }: { data: number[] }) {
  const max = Math.max(...data, 1);
  return (
    <div className="flex items-end gap-2 h-25">
      {data.map((v, i) => {
        const isToday = i === 6;
        return (
          <div key={i} className="flex-1 flex flex-col items-center gap-1">
            <div
              className={`text-[9.5px] ${isToday ? "text-primary font-semibold" : "text-foreground-variant font-normal"}`}
            >
              {v}
            </div>
            <div
              className={`w-full min-h-0.5 rounded transition-[height,opacity] duration-[180ms] ease-out ${isToday ? "bg-primary" : "bg-foreground"} ${
                v === 0 ? "opacity-15"
                : isToday ? "opacity-100"
                : "opacity-85"
              }`}
              style={{ height: `${(v / max) * 80}px` }}
            />
          </div>
        );
      })}
    </div>
  );
}

function RecentRow({ session, modeLabel }: { session: DictationSession; modeLabel: Record<PolishMode, string> }) {
  const { t } = useTranslation();
  return (
    <div className="px-[18px] py-3 border-b border-border/20 flex gap-3 items-start">
      <div className="flex flex-col items-start gap-1 min-w-[60px]">
        <span className="text-[11px] font-mono text-foreground-variant">{formatTime(session.createdAt)}</span>
        <Pill size="sm" tone="default">
          {modeLabel[session.mode]}
        </Pill>
      </div>
      <div className="flex-1 text-[12.5px] text-foreground whitespace-pre-line leading-[1.55] overflow-hidden text-ellipsis line-clamp-2">
        {session.finalText.split("\n")[0]}
      </div>
      <span className="text-[10.5px] text-foreground-variant font-mono">
        {formatDuration(session.durationMs ?? 0, t)}
      </span>
    </div>
  );
}

function formatTime(iso: string): string {
  const d = new Date(iso);
  if (isNaN(d.getTime())) return iso;
  const now = new Date();
  const sameDay = d.toDateString() === now.toDateString();
  const pad = (n: number) => String(n).padStart(2, "0");
  if (sameDay) return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  return `${d.getMonth() + 1}/${d.getDate()}`;
}

function formatDuration(ms: number, t: ReturnType<typeof useTranslation>["t"]): string {
  if (ms <= 0) return "—";
  const sec = ms / 1000;
  if (sec < 60) return t("common.durationSeconds", { value: sec.toFixed(1) });
  return `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, "0")}`;
}

function weekDayLabels(names: string[]): string[] {
  const today = new Date().getDay();
  const out: string[] = [];
  for (let i = 6; i >= 0; i--) {
    out.push(names[(today - i + 7) % 7]);
  }
  return out;
}
