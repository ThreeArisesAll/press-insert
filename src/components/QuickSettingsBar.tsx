import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  AutoSpaceOff,
  AutoSpaceOn,
  CapsuleIcon,
  CapsuleIconOff,
  Check,
  ContentTooltipOff,
  ContentTooltipOn,
  CrownIcon,
  GlobeIcon,
  KeyIcon,
  Monitor,
  Moon,
  MapPin,
  SoundOff,
  SoundOn,
  Sun,
  TriggerHoldIcon,
  TriggerToggleIcon,
  UserGuide,
  WindowAlwaysOnTop,
  WindowMinimize,
  WindowNormal,
  WrenchIcon,
} from "./Icon";
import { Tooltip } from "./Tooltip";
import type { ThemeMode, WindowBehavior } from "../types";
import { SUPPORTED_LANGUAGES, type ShortcutBinding } from "../lib/types";
import { useI18n, SUPPORTED_LOCALES } from "../i18n";
import { blurAllFocusableElements } from "../utils/domFocus";
import { formatComboLabel } from "../lib/hotkey";
import { detectOS } from "../lib/detectOS";
import { useHotkeySettings } from "../state/HotkeySettingsContext";
import {
  useTheme,
  useWindowBehavior,
  useAutoAppendMultiTokenSpace,
  useContentItemTooltipEnabled,
  useSoundEnabled,
  useIsPro,
  useLicenseStore,
  useUIActions,
  useModalStore,
} from "../store";
import { useUiPreferencesStore } from "../store/useUiPreferencesStore";
const QUICK_SETTINGS_BUTTON_CLASS =
  "flex items-center justify-center transition-colors duration-200 perfect-flat hover:text-primary";

/**
 * Button blur handler - prevents focus from sticking after click.
 * Blurs immediately on focus to prevent Enter key from accidentally
 * triggering the button when the user navigates content with arrow keys.
 */
const blurOnFocus = (e: React.FocusEvent<HTMLButtonElement>) => {
  e.currentTarget.blur();
};

const blurAfterClick = (e: React.MouseEvent<HTMLButtonElement>) => {
  // Use setTimeout to blur after React finishes processing the click event.
  // This prevents focus from sticking, which would cause Enter key to
  // accidentally trigger the button when user navigates with arrow keys.
  const button = e.currentTarget as HTMLButtonElement;
  setTimeout(() => {
    button.blur();
  }, 0);
};

export interface QuickSettingsBarProps {
  onUserGuideClick: () => void;
  onLicenseClick: () => void;
}

/**
 * QuickSettingsBar Component
 * Top quick settings bar with quick toggle actions.
 *
 * Self-governing: reads UI preferences from stores directly.
 * Only navigation callbacks are accepted as props.
 */
export const QuickSettingsBar: React.FC<QuickSettingsBarProps> = ({ onUserGuideClick, onLicenseClick }) => {
  const theme = useTheme();
  const windowBehavior = useWindowBehavior();
  const autoAppendMultiTokenSpace = useAutoAppendMultiTokenSpace();
  const contentItemTooltipEnabled = useContentItemTooltipEnabled();
  const soundEnabled = useSoundEnabled();
  const isPro = useIsPro();
  const devTogglePremium = useLicenseStore((state) => state.devTogglePremium);
  const { setTheme, setWindowBehavior, setAutoAppendMultiTokenSpace, setContentItemTooltipEnabled, setSoundEnabled } =
    useUIActions();
  const { prefs, updatePrefs } = useHotkeySettings();
  const triggerMode = prefs?.hotkey.mode ?? "toggle";
  const openModal = useModalStore((s) => s.openModal);

  const handleThemeToggle = () => {
    const themes: ThemeMode[] = ["light", "dark", "system"];
    const currentIndex = themes.indexOf(theme);
    const nextTheme = themes[(currentIndex + 1) % themes.length];
    setTheme(nextTheme);
  };

  const getThemeIcon = () => {
    switch (theme) {
      case "light":
        return <Sun className="w-4 h-4" />;
      case "dark":
        return <Moon className="w-4 h-4" />;
      default:
        return <Monitor className="w-4 h-4" />;
    }
  };

  const handleWindowBehaviorToggle = () => {
    const behaviors: WindowBehavior[] = isMac ? ["normal", "always-on-top"] : ["normal", "minimize", "always-on-top"];
    const currentIndex = behaviors.indexOf(windowBehavior);
    const nextIndex = currentIndex === -1 ? 0 : (currentIndex + 1) % behaviors.length;
    const nextBehavior = behaviors[nextIndex];
    setWindowBehavior(nextBehavior);
  };

  const handleWindowBehaviorToggleRef = useRef(handleWindowBehaviorToggle);
  handleWindowBehaviorToggleRef.current = handleWindowBehaviorToggle;
  useEffect(() => {
    const handler = () => handleWindowBehaviorToggleRef.current();
    window.addEventListener("quick-settings:toggle-window-behavior", handler);
    return () => window.removeEventListener("quick-settings:toggle-window-behavior", handler);
  }, []);

  const getWindowBehaviorIcon = () => {
    switch (windowBehavior) {
      case "normal":
        return <WindowNormal className="w-4 h-4" />;
      case "minimize":
        return isMac ? <WindowNormal className="w-4 h-4" /> : <WindowMinimize className="w-4 h-4" />;
      default:
        return <WindowAlwaysOnTop className="w-4 h-4" />;
    }
  };

  const handleTriggerModeToggle = () => {
    if (!prefs) return;
    const nextMode = triggerMode === "toggle" ? "hold" : "toggle";
    void updatePrefs({ ...prefs, hotkey: { ...prefs.hotkey, mode: nextMode } });
  };

  const getTriggerModeIcon = () => {
    switch (triggerMode) {
      case "hold":
        return <TriggerHoldIcon className="w-4 h-4" />;
      default:
        return <TriggerToggleIcon className="w-4 h-4" />;
    }
  };

  const handleCapsuleToggle = () => {
    if (!prefs) return;
    void updatePrefs({ ...prefs, showCapsule: !prefs.showCapsule });
  };

  const { t, locale, setLocale } = useI18n();
  const [langOpen, setLangOpen] = useState(false);
  const langRef = useRef<HTMLDivElement>(null);
  const langFirstButtonRef = useRef<HTMLButtonElement>(null);

  const [translationTargetLangOpen, setTranslationTargetLangOpen] = useState(false);
  const translationTargetLangRef = useRef<HTMLDivElement>(null);
  const translationTargetLangFirstButtonRef = useRef<HTMLButtonElement>(null);

  const isMac = useMemo(() => detectOS() === "mac", []);
  const windowBehaviorShortcutLabel = isMac ? "\u2318W" : "Ctrl+W";
  const autoSpaceShortcutLabel = isMac ? "\u2318B" : "Ctrl+B";

  const langOptions = useMemo(
    () =>
      SUPPORTED_LOCALES.map((loc) => ({
        value: loc,
        label: t(
          `settings.language.${
            loc === "zh-CN" ? "zh"
            : loc === "zh-TW" ? "zhTW"
            : loc
          }`,
        ),
      })).sort((a, b) => a.label.localeCompare(b.label, "en")),
    [t],
  );

  const currentLangLabel = langOptions.find((opt) => opt.value === locale)?.label ?? locale;

  const translationHotkeyLabel = useMemo(
    () => formatComboLabel(prefs?.translationHotkey ?? ({} as ShortcutBinding)),
    [prefs?.translationHotkey],
  );

  const translationTargetLangOptions = useMemo(
    () => [
      { value: "", label: t("translation.target.disabled", { shortcut: translationHotkeyLabel }) },
      ...SUPPORTED_LANGUAGES.map((lang) => ({ value: lang, label: lang })),
    ],
    [t, translationHotkeyLabel],
  );

  useEffect(() => {
    if (langOpen && langFirstButtonRef.current) {
      langFirstButtonRef.current.focus();
    }
  }, [langOpen]);

  // Close language dropdown on outside click
  useEffect(() => {
    if (!langOpen) return;
    const handleClick = (e: MouseEvent) => {
      if (langRef.current && !langRef.current.contains(e.target as Node)) {
        setLangOpen(false);
      }
    };
    document.addEventListener("mousedown", handleClick);
    return () => document.removeEventListener("mousedown", handleClick);
  }, [langOpen]);

  useEffect(() => {
    if (langOpen || !langRef.current) {
      return;
    }
    blurAllFocusableElements(langRef.current);
  }, [langOpen]);

  useEffect(() => {
    if (translationTargetLangOpen && translationTargetLangFirstButtonRef.current) {
      translationTargetLangFirstButtonRef.current.focus();
    }
  }, [translationTargetLangOpen]);

  // Close translation target language dropdown on outside click
  useEffect(() => {
    if (!translationTargetLangOpen) return;
    const handleClick = (e: MouseEvent) => {
      if (translationTargetLangRef.current && !translationTargetLangRef.current.contains(e.target as Node)) {
        setTranslationTargetLangOpen(false);
      }
    };
    document.addEventListener("mousedown", handleClick);
    return () => document.removeEventListener("mousedown", handleClick);
  }, [translationTargetLangOpen]);

  useEffect(() => {
    if (translationTargetLangOpen || !translationTargetLangRef.current) {
      return;
    }
    blurAllFocusableElements(translationTargetLangRef.current);
  }, [translationTargetLangOpen]);

  // Keyboard shortcut: Cmd/Ctrl+B toggles auto-append multi-token space.
  const setAutoAppendMultiTokenSpaceRef = useRef(setAutoAppendMultiTokenSpace);
  setAutoAppendMultiTokenSpaceRef.current = setAutoAppendMultiTokenSpace;
  useEffect(() => {
    const handler = () => {
      const current = useUiPreferencesStore.getState().autoAppendMultiTokenSpace;
      setAutoAppendMultiTokenSpaceRef.current(!current);
    };
    window.addEventListener("quick-settings:toggle-auto-space", handler);
    return () => window.removeEventListener("quick-settings:toggle-auto-space", handler);
  }, []);

  const handleTranslationTargetChange = (lang: string) => {
    if (!prefs) return;
    void updatePrefs({ ...prefs, translationTargetLanguage: lang });
    setTranslationTargetLangOpen(false);
  };

  const isTranslationTargetSet = !!prefs?.translationTargetLanguage;

  const translationTargetLabel =
    prefs?.translationTargetLanguage || t("translation.target.disabled", { shortcut: translationHotkeyLabel });

  const getWindowBehaviorLabelKey = () => {
    switch (windowBehavior) {
      case "normal":
        return "windowBehavior.normal";
      case "minimize":
        return isMac ? "windowBehavior.normal" : "windowBehavior.minimizeToTray";
      default:
        return "windowBehavior.alwaysOnTop";
    }
  };

  return (
    <nav className="flex items-center justify-center px-4 py-2 bg-surface border-b border-border/20">
      <div className="flex items-center gap-3">
        <Tooltip
          content={t("nav.theme", {
            mode: t(
              theme === "light" ? "theme.light"
              : theme === "dark" ? "theme.dark"
              : "theme.system",
            ),
          })}
          placement="bottom"
        >
          <button
            type="button"
            onClick={handleThemeToggle}
            onFocus={blurOnFocus}
            onMouseDown={blurAfterClick}
            className={`${QUICK_SETTINGS_BUTTON_CLASS} text-foreground`}
            aria-label={t("nav.toggleTheme")}
          >
            {getThemeIcon()}
          </button>
        </Tooltip>

        {/* Language Switch */}
        <div
          ref={langRef}
          className="relative flex items-center"
          onKeyDown={(e) => {
            if (e.key === "Escape" && langOpen) {
              e.stopPropagation();
              setLangOpen(false);
            }
          }}
        >
          <Tooltip content={t("nav.switchGuiLanguage", { mode: currentLangLabel })} placement="bottom">
            <button
              type="button"
              onClick={() => setLangOpen((prev) => !prev)}
              onFocus={blurOnFocus}
              onMouseDown={blurAfterClick}
              className={`${QUICK_SETTINGS_BUTTON_CLASS} ${langOpen ? "text-primary" : "text-foreground"}`}
              aria-label={t("nav.switchGuiLanguage", { mode: currentLangLabel })}
              aria-expanded={langOpen}
            >
              <GlobeIcon className="w-4 h-4" />
            </button>
          </Tooltip>

          <div
            role="menu"
            aria-hidden={!langOpen}
            className={`absolute right-0 top-full mt-2 z-30 min-w-[112px] rounded-xl bg-surface-variant/80 backdrop-blur-[2px] perfect-flat overflow-hidden transition-opacity duration-200 ${
              langOpen ? "opacity-100 pointer-events-auto" : "opacity-0 pointer-events-none"
            }`}
          >
            {langOptions.map((opt, i) => (
              <button
                key={opt.value}
                ref={i === 0 ? langFirstButtonRef : undefined}
                onClick={() => {
                  setLocale(opt.value);
                  setLangOpen(false);
                }}
                className={`w-full px-3 py-2 text-left text-xs transition-colors duration-200 perfect-flat flex items-center justify-between gap-3 ${
                  locale === opt.value ?
                    "text-foreground bg-secondary/80 font-semibold"
                  : "text-foreground/80 hover:bg-primary"
                }`}
              >
                <span>{opt.label}</span>
                {locale === opt.value && <Check className="w-3.5 h-3.5" />}
              </button>
            ))}
          </div>
        </div>

        <Tooltip
          content={`${t("nav.windowMode", { mode: t(getWindowBehaviorLabelKey()) })} (${windowBehaviorShortcutLabel})`}
          placement="bottom"
        >
          <button
            type="button"
            onClick={handleWindowBehaviorToggle}
            onFocus={blurOnFocus}
            onMouseDown={blurAfterClick}
            className={`${QUICK_SETTINGS_BUTTON_CLASS} text-foreground`}
            aria-label={t("nav.toggleWindowMode")}
          >
            {getWindowBehaviorIcon()}
          </button>
        </Tooltip>

        <Tooltip content={soundEnabled ? t("nav.soundOn") : t("nav.soundOff")} placement="bottom">
          <button
            type="button"
            onClick={() => setSoundEnabled(!soundEnabled)}
            onFocus={blurOnFocus}
            onMouseDown={blurAfterClick}
            className={`${QUICK_SETTINGS_BUTTON_CLASS} ${soundEnabled ? "text-primary" : "text-foreground"}`}
            aria-label={t("nav.toggleSound")}
            aria-pressed={soundEnabled}
          >
            {soundEnabled ?
              <SoundOn className="w-4 h-4" />
            : <SoundOff className="w-4 h-4" />}
          </button>
        </Tooltip>

        <Tooltip content={contentItemTooltipEnabled ? t("nav.tooltipOn") : t("nav.tooltipOff")} placement="bottom">
          <button
            type="button"
            onClick={() => setContentItemTooltipEnabled(!contentItemTooltipEnabled)}
            onFocus={blurOnFocus}
            onMouseDown={blurAfterClick}
            className={`${QUICK_SETTINGS_BUTTON_CLASS} ${contentItemTooltipEnabled ? "text-primary" : "text-foreground"}`}
            aria-label={t("nav.toggleTooltip")}
            aria-pressed={contentItemTooltipEnabled}
          >
            {contentItemTooltipEnabled ?
              <ContentTooltipOn className="w-4 h-4" />
            : <ContentTooltipOff className="w-4 h-4" />}
          </button>
        </Tooltip>

        <Tooltip
          content={`${autoAppendMultiTokenSpace ? t("nav.autoSpaceOn") : t("nav.autoSpaceOff")} (${autoSpaceShortcutLabel})`}
          placement="bottom"
        >
          <button
            type="button"
            onClick={() => setAutoAppendMultiTokenSpace(!autoAppendMultiTokenSpace)}
            onFocus={blurOnFocus}
            onMouseDown={blurAfterClick}
            className={`${QUICK_SETTINGS_BUTTON_CLASS} ${autoAppendMultiTokenSpace ? "text-primary" : "text-foreground"}`}
            aria-label={t("nav.toggleAutoSpace")}
            aria-pressed={autoAppendMultiTokenSpace}
          >
            {autoAppendMultiTokenSpace ?
              <AutoSpaceOn className="w-4 h-4" />
            : <AutoSpaceOff className="w-4 h-4" />}
          </button>
        </Tooltip>

        <Tooltip content={t("nav.findLostFiles")} placement="bottom">
          <button
            type="button"
            onClick={() => openModal("findLostFiles")}
            onFocus={blurOnFocus}
            onMouseDown={blurAfterClick}
            className={`${QUICK_SETTINGS_BUTTON_CLASS} text-foreground`}
            aria-label={t("nav.findLostFiles")}
          >
            <MapPin className="w-4 h-4" />
          </button>
        </Tooltip>

        {prefs && (
          <Tooltip
            content={t("nav.triggerMode", {
              mode: t(triggerMode === "toggle" ? "settings.recording.modeToggle" : "settings.recording.modeHold"),
            })}
            placement="bottom"
          >
            <button
              type="button"
              onClick={handleTriggerModeToggle}
              onFocus={blurOnFocus}
              onMouseDown={blurAfterClick}
              className={`${QUICK_SETTINGS_BUTTON_CLASS} text-foreground`}
              aria-label={t("nav.toggleTriggerMode")}
            >
              {getTriggerModeIcon()}
            </button>
          </Tooltip>
        )}

        {prefs && (
          <Tooltip
            content={t("nav.capsule", { mode: t(prefs.showCapsule ? "common.on" : "common.off") })}
            placement="bottom"
          >
            <button
              type="button"
              onClick={handleCapsuleToggle}
              onFocus={blurOnFocus}
              onMouseDown={blurAfterClick}
              className={`${QUICK_SETTINGS_BUTTON_CLASS} ${prefs.showCapsule ? "text-primary" : "text-foreground"}`}
              aria-label={t("nav.toggleCapsule")}
            >
              {prefs.showCapsule ?
                <CapsuleIcon className="w-4 h-4" />
              : <CapsuleIconOff className="w-4 h-4" />}
            </button>
          </Tooltip>
        )}

        {/* Translation Target Language */}
        <div
          ref={translationTargetLangRef}
          className="relative flex items-center"
          onKeyDown={(e) => {
            if (e.key === "Escape" && translationTargetLangOpen) {
              e.stopPropagation();
              setTranslationTargetLangOpen(false);
            }
          }}
        >
          <Tooltip
            content={t("nav.translationTargetLanguage", { language: translationTargetLabel })}
            placement="bottom"
          >
            <button
              type="button"
              onClick={() => setTranslationTargetLangOpen((prev) => !prev)}
              onFocus={blurOnFocus}
              onMouseDown={blurAfterClick}
              className={`${QUICK_SETTINGS_BUTTON_CLASS} ${isTranslationTargetSet || translationTargetLangOpen ? "text-primary" : "text-foreground"}`}
              aria-label={t("nav.toggleTranslationTargetLanguage")}
              aria-expanded={translationTargetLangOpen}
            >
              <svg
                xmlns="http://www.w3.org/2000/svg"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                className="w-4 h-4"
              >
                <circle cx="12" cy="12" r="10" />
                <circle cx="12" cy="12" r="6" />
                <circle cx="12" cy="12" r="2" />
                {!isTranslationTargetSet && <line x1="4" y1="20" x2="20" y2="4" />}
              </svg>
            </button>
          </Tooltip>

          <div
            role="menu"
            aria-hidden={!translationTargetLangOpen}
            className={`absolute right-0 top-full mt-2 z-30 min-w-[200px] rounded-xl bg-surface-variant/80 backdrop-blur-[2px] perfect-flat overflow-hidden transition-opacity duration-200 ${
              translationTargetLangOpen ? "opacity-100 pointer-events-auto" : "opacity-0 pointer-events-none"
            }`}
          >
            {translationTargetLangOptions.map((opt, i) => (
              <button
                key={opt.value}
                ref={i === 0 ? translationTargetLangFirstButtonRef : undefined}
                onClick={() => handleTranslationTargetChange(opt.value)}
                className={`w-full px-3 py-2 text-left text-xs transition-colors duration-200 perfect-flat flex items-center justify-between gap-3 ${
                  prefs?.translationTargetLanguage === opt.value ?
                    "text-foreground bg-secondary/80 font-semibold"
                  : "text-foreground/80 hover:bg-primary"
                }`}
              >
                <span>{opt.label}</span>
                {prefs?.translationTargetLanguage === opt.value && <Check className="w-3.5 h-3.5" />}
              </button>
            ))}
          </div>
        </div>

        <Tooltip content={t("nav.userGuide")} placement="bottom">
          <button
            type="button"
            onClick={onUserGuideClick}
            onFocus={blurOnFocus}
            onMouseDown={blurAfterClick}
            className={`${QUICK_SETTINGS_BUTTON_CLASS} text-foreground`}
            aria-label={t("nav.openUserGuide")}
          >
            <UserGuide className="w-4 h-4" />
          </button>
        </Tooltip>

        <Tooltip content={t(isPro ? "nav.licensePro" : "nav.licenseFree")} placement="bottom">
          <button
            type="button"
            onClick={onLicenseClick}
            onFocus={blurOnFocus}
            onMouseDown={blurAfterClick}
            className={`${QUICK_SETTINGS_BUTTON_CLASS} text-foreground`}
            aria-label={t("nav.licenseStatus")}
          >
            {isPro ?
              <CrownIcon className="w-4 h-4 text-primary" />
            : <KeyIcon className="w-4 h-4" />}
          </button>
        </Tooltip>

        {import.meta.env.DEV && (
          <Tooltip content={t("nav.devTogglePremium")} placement="bottom">
            <button
              type="button"
              onClick={() => void devTogglePremium(!isPro)}
              onFocus={blurOnFocus}
              onMouseDown={blurAfterClick}
              className={`${QUICK_SETTINGS_BUTTON_CLASS} ${isPro ? "text-primary" : "text-foreground"}`}
              aria-label={t("nav.devTogglePremium")}
              aria-pressed={isPro}
            >
              <WrenchIcon className="w-4 h-4" />
            </button>
          </Tooltip>
        )}
      </div>
    </nav>
  );
};

/**
 * ThemeToggleButton Component
 * Standalone theme toggle button
 */
export const ThemeToggleButton: React.FC<{
  theme: ThemeMode;
  onChange: (theme: ThemeMode) => void;
  className?: string;
}> = ({ theme, onChange, className = "" }) => {
  const { t } = useI18n();
  const getThemeIcon = () => {
    switch (theme) {
      case "light":
        return <Sun className="w-4 h-4" />;
      case "dark":
        return <Moon className="w-4 h-4" />;
      case "system":
        return <Monitor className="w-4 h-4" />;
      default:
        return <Monitor className="w-4 h-4" />;
    }
  };

  const handleToggle = () => {
    const themes: ThemeMode[] = ["light", "dark", "system"];
    const currentIndex = themes.indexOf(theme);
    const nextTheme = themes[(currentIndex + 1) % themes.length];
    onChange(nextTheme);
  };

  return (
    <button
      onClick={handleToggle}
      onFocus={blurOnFocus}
      onMouseDown={blurAfterClick}
      className={`transition-colors duration-200 perfect-flat text-foreground hover:text-secondary ${className}`}
      aria-label={t("nav.toggleTheme")}
      title={t("nav.currentTheme", {
        mode: t(
          theme === "light" ? "theme.light"
          : theme === "dark" ? "theme.dark"
          : "theme.system",
        ),
      })}
    >
      {getThemeIcon()}
    </button>
  );
};
