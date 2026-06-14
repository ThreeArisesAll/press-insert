// 高级 → Less Computer 配置：启用开关、后端（Claude / OpenCode）、模型 / 权限模式 / 工作目录。
// 「按住说话键」在 通用 → 快捷键 里配置（见 ShortcutsSection），这里不再重复。
// 配置经 UserPreferences 持久化；启用后 coordinator 才注册热键。

import { useTranslation } from "react-i18next";
import { detectOS } from "../../../../components/WindowChrome";
import type { CodingAgentPermissionMode, CodingAgentProviderId } from "../../../../lib/types";
import { useHotkeySettings } from "../../../../state/HotkeySettingsContext";
import { STYLES } from "../";
import Select from "../../../ui/Select";
import { SectionDesc, SectionTitle, SettingRow, Toggle } from "./shared";

const PERMISSION_MODES: CodingAgentPermissionMode[] = ["acceptEdits", "plan", "default", "bypassPermissions"];

export function CodingAgentSection() {
  const { t } = useTranslation();
  const { prefs, updatePrefs: savePrefs } = useHotkeySettings();
  const os = detectOS();

  if (os === "win") return null;

  if (!prefs) {
    return (
      <div className={STYLES.aiCard}>
        <div className="text-xs text-foreground-variant">{t("common.loading")}</div>
      </div>
    );
  }

  const enabled = prefs.codingAgentEnabled;

  return (
    <div className={STYLES.aiCard}>
      <SectionTitle>{t("settings.codingAgent.title")}</SectionTitle>
      <SectionDesc>{t("settings.codingAgent.desc")}</SectionDesc>

      <SettingRow label={t("settings.codingAgent.enable")} desc={t("settings.codingAgent.hotkeyHint")}>
        <Toggle on={enabled} onToggle={(next) => void savePrefs({ ...prefs, codingAgentEnabled: next })} />
      </SettingRow>

      {enabled && (
        <>
          {/* 「按住说话键」配置已挪到 通用 → 快捷键，避免和这里重复。本区只留后端/模型等高级项。 */}
          <SettingRow label={t("settings.codingAgent.provider")}>
            <Select
              value={prefs.codingAgentProvider}
              options={[
                { value: "claude-code-cli", label: "Claude Code" },
                { value: "opencode-cli", label: t("settings.codingAgent.providerOpenCodeSoon") },
              ]}
              onChange={(v) => void savePrefs({ ...prefs, codingAgentProvider: v as CodingAgentProviderId })}
              className={`${STYLES.aiSelect} max-w-[240px]`}
            />
          </SettingRow>

          <SettingRow label={t("settings.codingConsole.permissionMode")}>
            <Select
              value={prefs.codingAgentPermissionMode}
              options={PERMISSION_MODES.map((m) => ({ value: m, label: t(`settings.codingConsole.mode.${m}`) }))}
              onChange={(v) => void savePrefs({ ...prefs, codingAgentPermissionMode: v as CodingAgentPermissionMode })}
              className={`${STYLES.aiSelect} max-w-[240px]`}
            />
          </SettingRow>

          <SettingRow label={t("settings.codingAgent.model")} desc={t("settings.codingAgent.modelHint")}>
            <Select
              value={prefs.codingAgentModel ?? ""}
              options={[
                { value: "", label: t("settings.codingAgent.modelDefault") },
                { value: "haiku", label: "Haiku" },
                { value: "sonnet", label: "Sonnet" },
                { value: "opus", label: "Opus" },
              ]}
              onChange={(v) => void savePrefs({ ...prefs, codingAgentModel: v === "" ? null : String(v) })}
              className={`${STYLES.aiSelect} max-w-[240px]`}
            />
          </SettingRow>

          <SettingRow label={t("settings.codingConsole.workdir")} desc={t("settings.codingConsole.workdirDesc")}>
            <input
              type="text"
              value={prefs.codingAgentWorkdir ?? ""}
              placeholder={t("settings.codingConsole.workdirPlaceholder")}
              spellCheck={false}
              onChange={(e) => {
                const v = e.target.value.trim();
                void savePrefs({ ...prefs, codingAgentWorkdir: v === "" ? null : v });
              }}
              className={STYLES.aiInput}
            />
          </SettingRow>
        </>
      )}
    </div>
  );
}
