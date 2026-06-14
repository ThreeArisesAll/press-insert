// 关于 → 版本信息 / 文档链接。

import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Icon } from "../../../../components/Icon";
import { openExternal } from "../../../../lib/ipc";
import { APP_VERSION_LABEL } from "../../../../lib/appVersion";
import { STYLES } from "../";
import { SectionTitle } from "./shared";

export function AboutSection() {
  const { t } = useTranslation();
  const [qqCopied, setQqCopied] = useState(false);
  const qqCopiedRef = useRef<number | null>(null);

  useEffect(
    () => () => {
      if (qqCopiedRef.current) clearTimeout(qqCopiedRef.current);
    },
    [],
  );

  const copyQq = () => {
    navigator.clipboard?.writeText("1078960553");
    setQqCopied(true);
    if (qqCopiedRef.current) clearTimeout(qqCopiedRef.current);
    qqCopiedRef.current = window.setTimeout(() => setQqCopied(false), 1500);
  };

  return (
    <>
      {/* ─── 版本信息 ─────────────────────────────────────────────── */}
      <div className={STYLES.aiCard}>
        <div className="flex items-center gap-3.5">
          <img
            src="AppIcon.png"
            alt=""
            className="h-14 w-14 rounded-[13px] shadow-[0_4px_10px_rgba(0,0,0,.10),0_0_0_0.5px_rgba(0,0,0,.06)]"
          />
          <div className="min-w-0 flex-1">
            <div className="text-[17px] font-semibold">PressInsert</div>
            <div className="mt-0.5 text-xs text-foreground-variant">
              {t("modal.about.tagline")} · {APP_VERSION_LABEL}
            </div>
          </div>
        </div>
      </div>

      {/* ─── 文档链接 ─────────────────────────────────────────────── */}
      <div className={STYLES.aiCard}>
        <SectionTitle>{t("settings.about.linksTitle")}</SectionTitle>
        <div
          className="grid gap-4 border-t border-border/20 py-3.5"
          style={{ gridTemplateColumns: "minmax(0, 180px) minmax(0, 1fr)" }}
        >
          <div className="flex items-center">{t("modal.about.source")}</div>
          <div>
            <button
              className="px-2.5 py-1.5 text-xs rounded-md border border-border/40 bg-surface text-foreground cursor-pointer font-inherit transition-colors duration-200 hover:bg-surface-variant"
              onClick={() => openExternal("https://github.com/ThreeArisesAll/press-insert")}
            >
              GitHub
            </button>
          </div>
        </div>
        <div
          className="grid gap-4 border-t border-border/20 py-3.5"
          style={{ gridTemplateColumns: "minmax(0, 180px) minmax(0, 1fr)" }}
        >
          <div className="flex items-center">{t("modal.about.docs")}</div>
          <div>
            <button
              className="px-2.5 py-1.5 text-xs rounded-md border border-border/40 bg-surface text-foreground cursor-pointer font-inherit transition-colors duration-200 hover:bg-surface-variant"
              onClick={() => openExternal("https://github.com/ThreeArisesAll/press-insert#readme")}
            >
              {t("modal.about.docsBtn")}
            </button>
          </div>
        </div>
        <div
          className="grid gap-4 border-t border-border/20 py-3.5"
          style={{ gridTemplateColumns: "minmax(0, 180px) minmax(0, 1fr)" }}
        >
          <div className="flex items-center">{t("modal.about.feedback")}</div>
          <div>
            <button
              className="px-2.5 py-1.5 text-xs rounded-md border border-border/40 bg-surface text-foreground cursor-pointer font-inherit transition-colors duration-200 hover:bg-surface-variant"
              onClick={() => openExternal("https://github.com/ThreeArisesAll/press-insert/issues")}
            >
              {t("modal.about.feedbackBtn")}
            </button>
          </div>
        </div>
        <div
          className="grid gap-4 border-t border-border/20 py-3.5 items-center"
          style={{ gridTemplateColumns: "minmax(0, 180px) minmax(0, 1fr)" }}
        >
          <div className="flex items-center">{t("modal.about.qq")}</div>
          <div className="flex gap-1.5 items-center">
            <kbd className="px-2.5 text-xs font-mono rounded-md bg-surface-variant border border-border/40 shadow-[0_1px_0_rgba(0,0,0,0.04)] text-foreground-variant">
              1078960553
            </kbd>
            <button
              onClick={copyQq}
              title={t("modal.about.copyQq")}
              className="px-2.5 py-1.5 text-xs rounded-md border border-border/40 bg-surface text-foreground cursor-pointer font-inherit transition-colors duration-200 hover:bg-surface-variant"
            >
              <Icon name="copy" size={14} />
            </button>
            {qqCopied && <span className="text-[11px] text-green-500 whitespace-nowrap">{t("common.copied")}</span>}
          </div>
        </div>
      </div>
    </>
  );
}
