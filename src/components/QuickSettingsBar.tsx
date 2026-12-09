import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  AutoSpaceOn,
  Check,
  ContentTooltipOn,
  CrownIcon,
  GlobeIcon,
  Icon,
  KeyIcon,
  Monitor,
  Moon,
  MapPin,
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
  useLayoutMode,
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
import { dropdownTransitionClass } from "../hooks/useMountedTransition";
import { isSplitWidthAllowed, resolveEffectiveLayoutMode } from "../utils/layoutMode";
const QUICK_SETTINGS_BUTTON_CLASS =
  "flex items-center justify-center transition-colors duration-200 perfect-flat hover:text-primary";

type QuickSettingsToggle = "sound" | "contentTooltip" | "autoSpace" | "devPremium";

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
  containerWidth?: number;
}

/**
 * QuickSettingsBar Component
 * Top quick settings bar with quick toggle actions.
 *
 * Self-governing: reads UI preferences from stores directly.
 * Only navigation callbacks are accepted as props.
 */
export const QuickSettingsBar: React.FC<QuickSettingsBarProps> = ({
  onUserGuideClick,
  onLicenseClick,
  containerWidth,
}) => {
  const theme = useTheme();
  const layoutMode = useLayoutMode();
  const windowBehavior = useWindowBehavior();
  const autoAppendMultiTokenSpace = useAutoAppendMultiTokenSpace();
  const contentItemTooltipEnabled = useContentItemTooltipEnabled();
  const soundEnabled = useSoundEnabled();
  const isPro = useIsPro();
  const devTogglePremium = useLicenseStore((state) => state.devTogglePremium);
  const {
    setTheme,
    setLayoutMode,
    setWindowBehavior,
    setAutoAppendMultiTokenSpace,
    setContentItemTooltipEnabled,
    setSoundEnabled,
  } = useUIActions();
  const [measuredWindowWidth, setMeasuredWindowWidth] = useState<number>(() =>
    typeof window !== "undefined" && window.innerWidth > 0 ? window.innerWidth : 800,
  );
  useEffect(() => {
    if (containerWidth !== undefined) return;
    const onResize = () => setMeasuredWindowWidth(window.innerWidth);
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [containerWidth]);
  const activeWidth = containerWidth ?? measuredWindowWidth;
  const splitWidthAllowed = isSplitWidthAllowed(activeWidth);
  const effectiveLayoutMode = resolveEffectiveLayoutMode(layoutMode, activeWidth);
  const { prefs, updatePrefs } = useHotkeySettings();
  const triggerMode = prefs?.hotkey.mode ?? "toggle";
  const openModal = useModalStore((s) => s.openModal);
  const [suppressedToggleHover, setSuppressedToggleHover] = useState<QuickSettingsToggle | null>(null);

  const getToggleButtonClassName = (toggle: QuickSettingsToggle, enabled: boolean) => {
    const suppressHoverHighlight = !enabled && suppressedToggleHover === toggle;
    return `${QUICK_SETTINGS_BUTTON_CLASS} ${enabled ? "text-primary" : "text-foreground"} ${
      suppressHoverHighlight ? "hover:!text-foreground !duration-0" : ""
    }`;
  };

  const prepareToggleStateChange = (toggle: QuickSettingsToggle, wasEnabled: boolean) => {
    setSuppressedToggleHover((current) =>
      wasEnabled ? toggle
      : current === toggle ? null
      : current,
    );
  };

  const clearToggleHoverSuppression = (toggle: QuickSettingsToggle) => {
    setSuppressedToggleHover((current) => (current === toggle ? null : current));
  };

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

  const handleAutoSpaceToggle = () => {
    const current = useUiPreferencesStore.getState().autoAppendMultiTokenSpace;
    prepareToggleStateChange("autoSpace", current);
    setAutoAppendMultiTokenSpace(!current);
  };

  // Keyboard shortcut: Cmd/Ctrl+B toggles auto-append multi-token space.
  const handleAutoSpaceToggleRef = useRef(handleAutoSpaceToggle);
  handleAutoSpaceToggleRef.current = handleAutoSpaceToggle;
  useEffect(() => {
    const handler = () => handleAutoSpaceToggleRef.current();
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
      <div className="flex items-center gap-2">
        {/* Original Single | Two-Column Split Segmented Rocker (shared ui_layout_mode KV in pi.db) */}
        <Tooltip
          content={splitWidthAllowed ? t("nav.toggleLayoutMode") : t("nav.layoutNarrowLocked")}
          placement="bottom"
        >
          <div
            role="group"
            aria-label={t("nav.toggleLayoutMode")}
            data-testid="layout-mode-toggle"
            data-effective-layout={effectiveLayoutMode}
            className="inline-flex items-center rounded-lg border border-border/30 bg-background/70 p-0.5 mr-1"
          >
            <button
              id="desktop-e2e-layout-single"
              type="button"
              data-testid="layout-mode-single"
              aria-pressed={effectiveLayoutMode === "single"}
              onClick={() => setLayoutMode("single")}
              onFocus={blurOnFocus}
              onMouseDown={blurAfterClick}
              className={`px-2 py-0.5 rounded-md text-[11px] font-semibold transition-colors duration-150 perfect-flat cursor-pointer ${
                effectiveLayoutMode === "single" ?
                  "bg-surface text-foreground shadow-sm border border-border/30"
                : "text-foreground-variant hover:text-foreground border border-transparent"
              }`}
            >
              {t("nav.layoutSingle")}
            </button>
            <button
              id="desktop-e2e-layout-split"
              type="button"
              data-testid="layout-mode-split"
              aria-pressed={effectiveLayoutMode === "split"}
              aria-disabled={!splitWidthAllowed || undefined}
              onClick={() => setLayoutMode("split")}
              onFocus={blurOnFocus}
              onMouseDown={blurAfterClick}
              className={`px-2 py-0.5 rounded-md text-[11px] font-semibold transition-colors duration-150 perfect-flat cursor-pointer ${
                effectiveLayoutMode === "split" ?
                  "bg-surface text-foreground shadow-sm border border-border/30"
                : "text-foreground-variant hover:text-foreground border border-transparent"
              } ${!splitWidthAllowed ? "opacity-45" : ""}`}
            >
              {t("nav.layoutSplit")}
            </button>
          </div>
        </Tooltip>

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
            id="desktop-e2e-theme-toggle"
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
            className={`absolute right-0 top-full mt-2 z-30 min-w-[112px] rounded-xl bg-surface-variant/80 backdrop-blur-[2px] perfect-flat overflow-hidden ${dropdownTransitionClass(langOpen)}`}
          >
            {langOptions.map((opt, i) => (
              <button
                key={opt.value}
                ref={i === 0 ? langFirstButtonRef : undefined}
                onClick={() => {
                  setLocale(opt.value);
                  setLangOpen(false);
                }}
                className={`w-full px-3 py-2 text-left text-xs transition-colors duration-200 perfect-flat flex items-center justify-between gap-2 ${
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
            onClick={() => {
              prepareToggleStateChange("sound", soundEnabled);
              setSoundEnabled(!soundEnabled);
            }}
            onFocus={blurOnFocus}
            onMouseDown={blurAfterClick}
            onMouseEnter={() => clearToggleHoverSuppression("sound")}
            onMouseLeave={() => clearToggleHoverSuppression("sound")}
            className={getToggleButtonClassName("sound", soundEnabled)}
            aria-label={t("nav.toggleSound")}
            aria-pressed={soundEnabled}
          >
            <SoundOn className="w-4 h-4" />
          </button>
        </Tooltip>

        <Tooltip content={contentItemTooltipEnabled ? t("nav.tooltipOn") : t("nav.tooltipOff")} placement="bottom">
          <button
            type="button"
            onClick={() => {
              prepareToggleStateChange("contentTooltip", contentItemTooltipEnabled);
              setContentItemTooltipEnabled(!contentItemTooltipEnabled);
            }}
            onFocus={blurOnFocus}
            onMouseDown={blurAfterClick}
            onMouseEnter={() => clearToggleHoverSuppression("contentTooltip")}
            onMouseLeave={() => clearToggleHoverSuppression("contentTooltip")}
            className={getToggleButtonClassName("contentTooltip", contentItemTooltipEnabled)}
            aria-label={t("nav.toggleTooltip")}
            aria-pressed={contentItemTooltipEnabled}
          >
            <ContentTooltipOn className="w-4 h-4" />
          </button>
        </Tooltip>

        <Tooltip
          content={`${autoAppendMultiTokenSpace ? t("nav.autoSpaceOn") : t("nav.autoSpaceOff")} (${autoSpaceShortcutLabel})`}
          placement="bottom"
        >
          <button
            type="button"
            onClick={handleAutoSpaceToggle}
            onFocus={blurOnFocus}
            onMouseDown={blurAfterClick}
            onMouseEnter={() => clearToggleHoverSuppression("autoSpace")}
            onMouseLeave={() => clearToggleHoverSuppression("autoSpace")}
            className={getToggleButtonClassName("autoSpace", autoAppendMultiTokenSpace)}
            aria-label={t("nav.toggleAutoSpace")}
            aria-pressed={autoAppendMultiTokenSpace}
          >
            <AutoSpaceOn className="w-4 h-4" />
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
              <Icon name="translate" size={16} className={isTranslationTargetSet ? undefined : "opacity-60"} />
            </button>
          </Tooltip>

          <div
            role="menu"
            aria-hidden={!translationTargetLangOpen}
            className={`absolute right-0 top-full mt-2 z-30 min-w-[200px] rounded-xl bg-surface-variant/80 backdrop-blur-[2px] perfect-flat overflow-hidden ${dropdownTransitionClass(translationTargetLangOpen)}`}
          >
            {translationTargetLangOptions.map((opt, i) => (
              <button
                key={opt.value}
                ref={i === 0 ? translationTargetLangFirstButtonRef : undefined}
                onClick={() => handleTranslationTargetChange(opt.value)}
                className={`w-full px-3 py-2 text-left text-xs transition-colors duration-200 perfect-flat flex items-center justify-between gap-2 ${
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
              onClick={() => {
                prepareToggleStateChange("devPremium", isPro);
                void devTogglePremium(!isPro);
              }}
              onFocus={blurOnFocus}
              onMouseDown={blurAfterClick}
              onMouseEnter={() => clearToggleHoverSuppression("devPremium")}
              onMouseLeave={() => clearToggleHoverSuppression("devPremium")}
              className={getToggleButtonClassName("devPremium", isPro)}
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
