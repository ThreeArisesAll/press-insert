// LessComputerPanel.tsx — Less Computer 语音 Agent 浮窗（窗口 label = "less-computer"）。
//
// 把「按住专用键说话 → Agent 操控电脑」的交互渲染成聊天结构：
//   - 用户气泡：语音指令转写（`user` 事件，开启新会话并清空旧内容）。
//   - 助手气泡：流式回复（`delta` 累积）+ 工具调用 chip（`tool`）。
//   - 内联审批卡（`approval`）：高风险动作被护栏拦下时弹 Approve / Deny。
//   - 完成（`completed`）落最终结果 + 成本；出错（`error`）红色样式。
//
// 窗口随内容自适应高度（measure content → setSize），不可拖动、置顶、磨砂。
// 仅 macOS 实际触发（后端只在 macOS 注册 Less Computer 热键并 emit 事件）。
// 关闭：Esc / ✕ → less_computer_window_dismiss → 后端隐藏窗口。

import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import DOMPurify from "dompurify";
import { isTauri, lessComputerApprove, lessComputerWindowDismiss, lessComputerWindowResize } from "../lib/ipc";
import type { LessComputerEvent } from "../lib/types";
import { renderQaMarkdown, renderQaPlainText } from "../lib/qaMarkdown";

type RunStatus = "idle" | "working" | "done" | "error" | "cancelled";

interface ToolChip {
  kind: "tool";
  name: string;
}

interface ApprovalCard {
  kind: "approval";
  token: string;
  command: string;
  reason: string;
  /** 用户已点过的结果，决定按钮禁用态。undefined = 待处理。 */
  decision?: "approved" | "denied";
}

/** 助手回复流里穿插的工具 chip / 审批卡，按到达顺序排列。 */
type Activity = ToolChip | ApprovalCard;

/** 一轮对话：用户一句 + 助手流式回复 + 其间的工具/审批 + 本轮收尾态。连续对话累积成数组。 */
interface Turn {
  user: string;
  answer: string;
  activities: Activity[];
  status: RunStatus;
  errorMsg: string;
  costUsd: number | null;
}

/** 对 turns 数组「最后一轮」做不可变更新。 */
function updateLastTurn(turns: Turn[], fn: (t: Turn) => Turn): Turn[] {
  if (turns.length === 0) return turns;
  return [...turns.slice(0, -1), fn(turns[turns.length - 1])];
}

const WINDOW_MIN_HEIGHT = 120;
const WINDOW_MAX_HEIGHT = 520;
const TOOLBAR_HEIGHT = 28;

export function LessComputerPanel() {
  const { t } = useTranslation();
  // 连续对话：每按一次说话键追加一轮（除非后端标记 fresh=新会话则清空重开）。
  const [turns, setTurns] = useState<Turn[]>([]);

  // ── 后端事件订阅（mount 一次）────────────────────────────────────────
  useEffect(() => {
    if (!isTauri) return;
    let unlisten: (() => void) | undefined;
    let cancelled = false;
    (async () => {
      try {
        const { listen } = await import("@tauri-apps/api/event");
        const handle = await listen<LessComputerEvent>("less-computer:event", (event) => applyEvent(event.payload));
        if (cancelled) handle();
        else unlisten = handle;
      } catch (error) {
        console.error("[LessComputer] listener setup failed", error);
      }
    })();
    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, []);

  const applyEvent = (ev: LessComputerEvent) => {
    switch (ev.kind) {
      case "user": {
        // 一轮新对话。fresh=true（后端无可续会话→新会话）则清空历史重开；否则追加为后续轮次。
        const fresh: Turn = {
          user: ev.text,
          answer: "",
          activities: [],
          status: "working",
          errorMsg: "",
          costUsd: null,
        };
        setTurns((prev) => (ev.fresh ? [fresh] : [...prev, fresh]));
        break;
      }
      case "started":
        setTurns((prev) => updateLastTurn(prev, (tn) => ({ ...tn, status: "working" })));
        break;
      case "delta":
        setTurns((prev) => updateLastTurn(prev, (tn) => ({ ...tn, answer: tn.answer + ev.text })));
        break;
      case "tool":
        setTurns((prev) =>
          updateLastTurn(prev, (tn) => ({ ...tn, activities: [...tn.activities, { kind: "tool", name: ev.name }] })),
        );
        break;
      case "approval":
        setTurns((prev) =>
          updateLastTurn(prev, (tn) => ({
            ...tn,
            activities: [
              ...tn.activities,
              { kind: "approval", token: ev.token, command: ev.command, reason: ev.reason },
            ],
          })),
        );
        break;
      case "completed":
        setTurns((prev) =>
          updateLastTurn(prev, (tn) => ({
            ...tn,
            answer: ev.text || tn.answer,
            costUsd: ev.costUsd ?? null,
            status: "done",
          })),
        );
        break;
      case "error":
        setTurns((prev) => updateLastTurn(prev, (tn) => ({ ...tn, errorMsg: ev.message, status: "error" })));
        break;
      case "cancelled":
        setTurns((prev) => updateLastTurn(prev, (tn) => ({ ...tn, status: "cancelled" })));
        break;
    }
  };

  const onApproval = (token: string, approved: boolean) => {
    setTurns((prev) =>
      prev.map((tn) => ({
        ...tn,
        activities: tn.activities.map((a) =>
          a.kind === "approval" && a.token === token ? { ...a, decision: approved ? "approved" : "denied" } : a,
        ),
      })),
    );
    void lessComputerApprove(token, approved);
  };

  const onClose = () => void lessComputerWindowDismiss();

  // ── Esc 关闭 ────────────────────────────────────────────────────────
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        void lessComputerWindowDismiss();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);

  // ── 内容自适应：measure 内容高 + toolbar → 回传后端 clamp + bottom-anchored 摆放，
  // 让内容增长向上撑开。超出 max 则窗口内部滚动。
  const contentRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!isTauri) return;
    const el = contentRef.current;
    if (!el) return;
    const measured = Math.ceil(el.scrollHeight) + TOOLBAR_HEIGHT;
    const target = Math.min(WINDOW_MAX_HEIGHT, Math.max(WINDOW_MIN_HEIGHT, measured));
    void lessComputerWindowResize(target);
  }, [turns]);

  // 自动滚动到底
  const scrollRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [turns]);

  return (
    <div className="backdrop-blur-xl lc-shell w-full h-screen flex flex-col rounded-[14px] overflow-hidden border border-foreground/12 bg-surface text-foreground isolate">
      <div className="lc-bg" aria-hidden />
      <Toolbar label={t("lessComputer.closeTooltip")} onClose={onClose} />
      <div ref={scrollRef} className="flex-1 min-h-0 overflow-auto relative z-[1]">
        <div ref={contentRef} className="p-[14px] flex flex-col gap-[10px]">
          {turns.map((turn, ti) => (
            <TurnView key={ti} turn={turn} onApproval={onApproval} t={t} />
          ))}
        </div>
      </div>
    </div>
  );
}

// ── 子组件 ────────────────────────────────────────────────────────────

/** 渲染单轮对话：用户气泡 → 工具/审批 → 助手流式回复 → 收尾(错误/花费)。 */
function TurnView({
  turn,
  onApproval,
  t,
}: {
  turn: Turn;
  onApproval: (token: string, approved: boolean) => void;
  t: ReturnType<typeof useTranslation>["t"];
}) {
  return (
    <>
      <UserBubble text={turn.user} label={t("lessComputer.you")} />
      {turn.activities.map((a, i) =>
        a.kind === "tool" ?
          <ToolChipRow key={`t${i}`} name={a.name} t={t} />
        : <ApprovalRow key={a.token} card={a} onDecide={onApproval} t={t} />,
      )}
      {turn.answer && <AssistantBubble markdown={turn.answer} working={turn.status === "working"} />}
      {turn.status === "working" && !turn.answer && <WorkingRow label={t("lessComputer.working")} />}
      {turn.status === "error" && <ErrorRow message={turn.errorMsg || t("lessComputer.error")} />}
      {turn.status === "cancelled" && <CostRow label={t("common.cancelled")} />}
      {turn.status === "done" && turn.costUsd != null && (
        <CostRow label={t("lessComputer.cost", { cost: turn.costUsd.toFixed(3) })} />
      )}
    </>
  );
}

function Toolbar({ label, onClose }: { label: string; onClose: () => void }) {
  return (
    // 顶栏作为拖动把手：按住空白处可把整个聊天框拖到屏幕任意位置（resize 会保住拖后的位置）。
    <div
      data-tauri-drag-region
      className="h-7 flex items-center px-2 border-b border-foreground/8 bg-surface-variant/70 backdrop-blur-[18px] backdrop-saturate-150 shrink-0 relative z-[1] cursor-grab"
    >
      <div data-tauri-drag-region className="flex-1 self-stretch" />
      <button
        onClick={onClose}
        onMouseDown={(event) => {
          event.preventDefault();
          event.stopPropagation();
        }}
        title={label}
        aria-label={label}
        className="w-[22px] h-[22px] border-0 rounded-md inline-flex items-center justify-center cursor-default p-0 bg-transparent text-foreground-variant transition-colors duration-150"
      >
        <svg width="11" height="11" viewBox="0 0 11 11">
          <path d="M1.5 1.5l8 8M9.5 1.5l-8 8" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
        </svg>
      </button>
    </div>
  );
}

function UserBubble({ text, label }: { text: string; label: string }) {
  return (
    <div className="lc-enter flex flex-col items-end gap-[3px]">
      <span className="text-[10.5px] text-foreground-variant font-semibold">{label}</span>
      <div className="max-w-[85%] px-3 py-2 rounded-[14px] rounded-br-[4px] bg-primary text-primary-foreground text-[13px] leading-[1.55] break-words">
        {text}
      </div>
    </div>
  );
}

function AssistantBubble({ markdown, working }: { markdown: string; working: boolean }) {
  const html = useMemo(() => {
    let rendered: string;
    try {
      rendered = renderQaMarkdown(markdown);
    } catch (error) {
      console.error("[LessComputer] markdown render failed", error);
      rendered = renderQaPlainText(String(markdown ?? ""));
    }
    // 兜底再消毒：qaMarkdown 已转义 raw HTML token，这里 DOMPurify 多一道防线，
    // 即便上游渲染逻辑回归也不会把恶意标记注入 DOM。
    return DOMPurify.sanitize(rendered, { ADD_ATTR: ["target", "rel"] });
  }, [markdown]);
  return (
    <div className="lc-enter flex flex-col items-start gap-[3px]">
      <div
        className="lc-answer max-w-[92%] px-3 py-2 rounded-[14px] rounded-bl-[4px] bg-foreground/[0.04] text-[13px] leading-[1.6] text-foreground break-words self-start"
        // eslint-disable-next-line react/no-danger
        dangerouslySetInnerHTML={{ __html: html }}
      />
      {working && <span className="lc-caret inline-block w-[6px] h-3 bg-primary ml-3 rounded-[1px]" />}
    </div>
  );
}

function ToolChipRow({ name, t }: { name: string; t: ReturnType<typeof useTranslation>["t"] }) {
  return (
    <div className="lc-enter flex">
      <span className="inline-flex items-center text-[11.5px] font-medium text-foreground bg-foreground/[0.045] border border-foreground/[0.06] rounded-lg px-2 py-1">
        <span aria-hidden className="mr-1">
          {"\u{1F6E0}"}
        </span>
        {t("lessComputer.tool", { name })}
      </span>
    </div>
  );
}

function WorkingRow({ label }: { label: string }) {
  return (
    <div className="flex items-center gap-2">
      <span className="lc-dot w-2 h-2 rounded-full bg-primary" />
      <span className="text-xs text-foreground-variant font-medium">{label}</span>
    </div>
  );
}

function ApprovalRow({
  card,
  onDecide,
  t,
}: {
  card: ApprovalCard;
  onDecide: (token: string, approved: boolean) => void;
  t: ReturnType<typeof useTranslation>["t"];
}) {
  const decided = card.decision != null;
  return (
    <div className="lc-enter flex flex-col gap-1.5 px-3 py-[10px] rounded-xl bg-destructive/5 border border-destructive/20">
      <div className="text-[12.5px] font-semibold text-foreground">{t("lessComputer.approvalTitle")}</div>
      <code className="font-mono text-[11.5px] text-foreground bg-foreground/5 rounded-md px-2 py-[5px] break-all">
        {card.command}
      </code>
      <div className="text-[11.5px] text-foreground-variant">{card.reason}</div>
      {!decided && (
        <div className="text-[11px] leading-[1.45] text-amber-700 dark:text-amber-500 bg-amber-500/10 border border-amber-500/25 rounded-md px-2 py-[5px]">
          {t("lessComputer.approvalRerunWarning")}
        </div>
      )}
      {decided ?
        <div className="text-[11.5px] font-semibold text-foreground-variant">
          {card.decision === "approved" ? t("lessComputer.approved") : t("lessComputer.denied")}
        </div>
      : <div className="flex gap-2">
          <button
            className="flex-1 rounded-lg px-[10px] py-[6px] text-xs font-semibold cursor-default bg-transparent border border-foreground/14 text-foreground"
            onMouseDown={(event) => event.stopPropagation()}
            onClick={() => onDecide(card.token, false)}
          >
            {t("lessComputer.deny")}
          </button>
          <button
            className="flex-1 border-0 rounded-lg px-[10px] py-[6px] text-xs font-semibold cursor-default bg-primary text-primary-foreground"
            onMouseDown={(event) => event.stopPropagation()}
            onClick={() => onDecide(card.token, true)}
          >
            {t("lessComputer.approve")}
          </button>
        </div>
      }
    </div>
  );
}

function ErrorRow({ message }: { message: string }) {
  return (
    <div className="px-3 py-2 rounded-[10px] bg-destructive/6 border border-destructive/18">
      <span className="text-[12.5px] text-destructive leading-[1.5]">{message}</span>
    </div>
  );
}

function CostRow({ label }: { label: string }) {
  return (
    <div className="flex">
      <span className="text-[11px] font-medium text-foreground-variant font-mono">{label}</span>
    </div>
  );
}

// ── 样式 ──────────────────────────────────────────────────────────────

const globalCss = `
@keyframes lc-pulse {
  0%, 100% { opacity: 1; transform: scale(1); }
  50%      { opacity: 0.35; transform: scale(.94); }
}
/* 内容进场：工具芯片 / 气泡 / 审批卡出现时柔和淡入上滑，而不是直接闪出。 */
@keyframes lc-enter {
  from { opacity: 0; transform: translateY(6px); }
  to   { opacity: 1; transform: translateY(0); }
}
.lc-shell { position: relative; }
.lc-bg {
  position: absolute;
  inset: -1px;
  border-radius: inherit;
  background:
    radial-gradient(120% 80% at 18% 0%, hsl(var(--background) / 0.72), rgba(255,255,255,0) 58%),
    linear-gradient(180deg, hsl(var(--surface-variant) / 0.78), hsl(var(--surface-variant) / 0.72));
  pointer-events: none;
  z-index: 0;
}
.lc-enter { animation: lc-enter 0.30s cubic-bezier(.16,1,.3,1) both; }
@media (prefers-reduced-motion: reduce) {
  .lc-enter { animation: none; }
  .lc-caret { animation: none; }
  .lc-dot   { animation: none; }
}
.lc-answer p        { margin: 0 0 6px; }
.lc-answer p:last-child { margin-bottom: 0; }
.lc-answer ul,
.lc-answer ol       { margin: 0 0 6px; padding-left: 18px; }
.lc-answer li       { margin: 2px 0; }
.lc-answer code     { font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", "Courier New", monospace; font-size: 12px;
                      padding: 1px 5px; border-radius: 4px;
                      background: hsl(var(--foreground) / 0.05); }
.lc-answer pre      { margin: 0 0 6px; padding: 8px 10px;
                      border-radius: 8px; background: hsl(var(--foreground) / 0.05);
                      overflow-x: auto; }
.lc-answer pre code { padding: 0; background: transparent; }
.lc-answer a        { color: hsl(var(--primary)); text-decoration: none; }
.lc-caret { animation: lc-pulse 0.9s cubic-bezier(.16,1,.3,1) infinite; }
.lc-dot   { animation: lc-pulse 1.2s cubic-bezier(.16,1,.3,1) infinite; }
`;

if (typeof document !== "undefined" && !document.getElementById("less-computer-panel-style")) {
  const tag = document.createElement("style");
  tag.id = "less-computer-panel-style";
  tag.textContent = globalCss;
  document.head.appendChild(tag);
}
