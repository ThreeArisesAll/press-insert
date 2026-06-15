// Advanced → Claude Console: detects claude installation and MCP (computer use) status,
// runs a headless claude invocation with streaming output and usage tracking. This is the
// minimum viable vertical slice of the "Quick Agent" engine, without audio/coordinator.

import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  codingAgentCancelTest,
  codingAgentCommandRisk,
  codingAgentDetect,
  codingAgentRunTest,
  isTauri,
  type ClaudeDetection,
  type CodingAgentEvent,
  type CodingAgentPermissionMode,
} from "../../../../lib/ipc";
import { STYLES } from "../";
import Select from "../../../ui/Select";
import { SectionDesc, SectionTitle, SettingRow } from "./shared";

const PERMISSION_MODES: CodingAgentPermissionMode[] = ["acceptEdits", "plan", "default", "bypassPermissions"];

export function ClaudeConsoleSection() {
  const { t } = useTranslation();
  const [detection, setDetection] = useState<ClaudeDetection | null>(null);
  const [detecting, setDetecting] = useState(false);
  const [exe, setExe] = useState("claude");
  const [workdir, setWorkdir] = useState("");
  const [permMode, setPermMode] = useState<CodingAgentPermissionMode>("acceptEdits");
  const [prompt, setPrompt] = useState("");
  const [running, setRunning] = useState(false);
  const [output, setOutput] = useState("");
  const [summary, setSummary] = useState<string | null>(null);
  const [risk, setRisk] = useState<string | null>(null);
  // Console collapsed by default: the heavy UI for testing (detection/input/output) is hidden
  // to keep the settings page clean.
  const [expanded, setExpanded] = useState(false);
  const outRef = useRef<HTMLPreElement | null>(null);

  async function runDetect() {
    setDetecting(true);
    try {
      setDetection(await codingAgentDetect(exe.trim() || undefined));
    } finally {
      setDetecting(false);
    }
  }

  // Subscribe to backend streaming events.
  useEffect(() => {
    if (!isTauri) return;
    let unlisten: (() => void) | undefined;
    let alive = true;
    void (async () => {
      const { listen } = await import("@tauri-apps/api/event");
      const un = await listen<CodingAgentEvent>("coding-agent:test", (e) => {
        const ev = e.payload;
        switch (ev.kind) {
          case "started":
            setOutput("");
            setSummary(null);
            break;
          case "delta":
            setOutput((prev) => prev + ev.text);
            break;
          case "tool_use":
            setOutput((prev) => `${prev}\n· ${t("settings.codingConsole.toolUse", { name: ev.name })}\n`);
            break;
          case "completed":
            setRunning(false);
            setSummary(
              ev.cost_usd != null ?
                t("settings.codingConsole.doneCost", { cost: ev.cost_usd.toFixed(4) })
              : t("settings.codingConsole.done"),
            );
            if (ev.text.trim()) setOutput((prev) => (prev.trim() ? prev : ev.text));
            break;
          case "cancelled":
            setRunning(false);
            setSummary(t("settings.codingConsole.cancelled"));
            break;
          case "error":
            setRunning(false);
            setSummary(`✗ ${ev.message}`);
            break;
        }
      });
      if (alive) unlisten = un;
      else un();
    })();
    return () => {
      alive = false;
      unlisten?.();
    };
  }, [t]);

  // Initial auto-detection.
  useEffect(() => {
    void runDetect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Auto-scroll output to bottom.
  useEffect(() => {
    if (outRef.current) outRef.current.scrollTop = outRef.current.scrollHeight;
  }, [output]);

  const onRun = async () => {
    const p = prompt.trim();
    if (!p || running) return;
    setRisk(await codingAgentCommandRisk(p));
    setRunning(true);
    setOutput("");
    setSummary(null);
    try {
      await codingAgentRunTest({
        prompt: p,
        exe: exe.trim() || undefined,
        permissionMode: permMode,
        workdir: workdir.trim() || undefined,
        maxBudgetUsd: 0.5,
      });
    } catch (err) {
      setRunning(false);
      setSummary(`✗ ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const installed = detection?.installed === true;

  return (
    <div className={STYLES.aiCard}>
      <button
        onClick={() => setExpanded((v) => !v)}
        className="flex items-center gap-2 w-full cursor-pointer bg-transparent border-none p-0 text-left"
      >
        <SectionTitle>{t("settings.codingConsole.title")}</SectionTitle>
        <span className="ml-auto text-xs text-foreground-variant">
          {expanded ? `${t("common.hide")} ▴` : `${t("common.show")} ▾`}
        </span>
      </button>
      <SectionDesc>{t("settings.codingConsole.desc")}</SectionDesc>

      {expanded && (
        <>
          <SettingRow label={t("settings.codingConsole.status")} desc={t("settings.codingConsole.guardNote")}>
            <div className="flex flex-col gap-1.5 w-full">
              <div className="flex items-center gap-2.5 flex-wrap">
                <button className={STYLES.aiInlineButton} disabled={detecting} onClick={() => void runDetect()}>
                  {detecting ? t("settings.codingConsole.detecting") : t("settings.codingConsole.detect")}
                </button>
                {detection && (
                  <span className={`text-xs ${installed ? "text-green-500" : "text-red-500"}`}>
                    {installed ?
                      `${t("settings.codingConsole.installed")} · v${detection.version ?? "?"}`
                    : t("settings.codingConsole.notInstalled")}
                  </span>
                )}
              </div>
              {detection && !installed && (
                <span className="text-[11.5px] text-foreground-variant leading-relaxed">
                  {t("settings.codingConsole.notInstalledHint")}
                </span>
              )}
              {detection && installed && (
                <span className="text-[11.5px] text-foreground-variant leading-relaxed">
                  {t("settings.codingConsole.mcpServers", { count: detection.mcpServers.length })}
                  {" · "}
                  {detection.hasComputerUse ?
                    t("settings.codingConsole.computerUsePresent")
                  : t("settings.codingConsole.computerUseAbsent")}
                </span>
              )}
            </div>
          </SettingRow>

          <SettingRow label={t("settings.codingConsole.exePath")}>
            <input
              type="text"
              value={exe}
              placeholder="claude"
              spellCheck={false}
              onChange={(e) => setExe(e.target.value)}
              className={STYLES.aiInput}
            />
          </SettingRow>

          <SettingRow label={t("settings.codingConsole.workdir")} desc={t("settings.codingConsole.workdirDesc")}>
            <input
              type="text"
              value={workdir}
              placeholder={t("settings.codingConsole.workdirPlaceholder")}
              spellCheck={false}
              onChange={(e) => setWorkdir(e.target.value)}
              className={STYLES.aiInput}
            />
          </SettingRow>

          <SettingRow label={t("settings.codingConsole.permissionMode")}>
            <Select
              value={permMode}
              onChange={(v) => setPermMode(v as CodingAgentPermissionMode)}
              options={PERMISSION_MODES.map((m) => ({ value: m, label: t(`settings.codingConsole.mode.${m}`) }))}
              className={`${STYLES.aiSelect} max-w-[220px]`}
              menuClassName="border border-border/20"
            />
          </SettingRow>

          <div className="pt-3.5 border-t border-border/20">
            <textarea
              value={prompt}
              placeholder={t("settings.codingConsole.promptPlaceholder")}
              rows={3}
              spellCheck={false}
              onChange={(e) => setPrompt(e.target.value)}
              className={STYLES.aiTextarea}
            />
            {risk && (
              <div className="mt-2 text-[11.5px] text-red-500 leading-relaxed">
                ⚠ {t("settings.codingConsole.riskWarn", { reason: risk })}
              </div>
            )}
            <div className="flex gap-2 mt-2.5 items-center">
              <button
                className={STYLES.aiInlineButton}
                disabled={!installed || running || prompt.trim() === ""}
                onClick={() => void onRun()}
              >
                {running ? t("settings.codingConsole.running") : t("settings.codingConsole.run")}
              </button>
              {running && (
                <button className={STYLES.aiDangerButton} onClick={() => void codingAgentCancelTest()}>
                  {t("settings.codingConsole.cancel")}
                </button>
              )}
              {!running && output !== "" && (
                <button
                  className={STYLES.aiInlineButton}
                  onClick={() => {
                    setOutput("");
                    setSummary(null);
                  }}
                >
                  {t("settings.codingConsole.clear")}
                </button>
              )}
              {summary && <span className="text-[11.5px] text-foreground-variant ml-auto">{summary}</span>}
            </div>
            <pre
              ref={outRef}
              className="mt-2.5 p-3 min-h-24 max-h-65 overflow-auto rounded-[10px] bg-surface-variant text-foreground font-mono text-xs leading-relaxed whitespace-pre-wrap break-words"
            >
              {output || t("settings.codingConsole.outputPlaceholder")}
            </pre>
          </div>
        </>
      )}
    </div>
  );
}
