import React from "react";
import {
  AutoSpaceOff,
  AutoSpaceOn,
  ContentTooltipOff,
  ContentTooltipOn,
  CrownIcon,
  DirectInsertOff,
  DirectInsertOn,
  KeyIcon,
  Monitor,
  Moon,
  Settings,
  Sun,
  UserGuide,
  WindowAlwaysOnTop,
  WindowMinimize,
  WindowNormal,
} from "./icons";
import { Tooltip } from "./Tooltip";
import type { ThemeMode, WindowBehavior } from "../types";
import packageJson from "../../package.json";

const APP_VERSION = packageJson.version;
const NAV_ICON_BUTTON_CLASS =
  "flex items-center justify-center transition-colors duration-200 perfect-flat hover:text-primary";

/**
 * Nav button blur handler - prevents focus from sticking after click.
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

export interface NavBarProps {
  theme: ThemeMode;
  windowBehavior: WindowBehavior;
  autoAppendComboSpace: boolean;
  directInsertEnabled: boolean;
  contentItemTooltipEnabled: boolean;
  isPremium: boolean;
  onThemeChange: (theme: ThemeMode) => void;
  onWindowBehaviorChange: (behavior: WindowBehavior) => void;
  onToggleAutoAppendComboSpace: () => void;
  onToggleDirectInsert: () => void;
  onToggleContentItemTooltip: () => void;
  onUserGuideClick: () => void;
  onLicenseClick: () => void;
  onOpenSettings: () => void;
}

/**
 * NavBar Component
 * Top navigation bar with app title and quick actions.
 */
export const NavBar: React.FC<NavBarProps> = ({
  theme,
  windowBehavior,
  autoAppendComboSpace,
  directInsertEnabled,
  contentItemTooltipEnabled,
  isPremium,
  onThemeChange,
  onWindowBehaviorChange,
  onToggleAutoAppendComboSpace,
  onToggleDirectInsert,
  onToggleContentItemTooltip,
  onUserGuideClick,
  onLicenseClick,
  onOpenSettings,
}) => {
  const handleThemeToggle = () => {
    const themes: ThemeMode[] = ["light", "dark", "system"];
    const currentIndex = themes.indexOf(theme);
    const nextTheme = themes[(currentIndex + 1) % themes.length];
    onThemeChange(nextTheme);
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
    const behaviors: WindowBehavior[] = ["normal", "minimize", "always-on-top"];
    const currentIndex = behaviors.indexOf(windowBehavior);
    const nextBehavior = behaviors[(currentIndex + 1) % behaviors.length];
    onWindowBehaviorChange(nextBehavior);
  };

  const getWindowBehaviorIcon = () => {
    switch (windowBehavior) {
      case "normal":
        return <WindowNormal className="w-4 h-4" />;
      case "minimize":
        return <WindowMinimize className="w-4 h-4" />;
      default:
        return <WindowAlwaysOnTop className="w-4 h-4" />;
    }
  };

  const getWindowBehaviorLabel = () => {
    switch (windowBehavior) {
      case "normal":
        return "Normal";
      case "minimize":
        return "Minimize to Tray";
      default:
        return "Always on Top";
    }
  };

  return (
    <nav className="flex items-center justify-between px-4 py-1 bg-surface border-b border-border/20">
      <div className="flex items-center gap-2">
        <h1 className="text-md text-foreground">
          Press Insert <span className="text-xs text-foreground-variant">v{APP_VERSION}</span>
        </h1>
      </div>

      <div className="flex items-center gap-3">
        <Tooltip
          content={`Direct Insert Mode: ${directInsertEnabled ? "On" : "Off"}`}
          placement="bottom"
        >
          <button
            type="button"
            onClick={onToggleDirectInsert}
            onFocus={blurOnFocus}
            onMouseDown={blurAfterClick}
            className={`${NAV_ICON_BUTTON_CLASS} ${
              directInsertEnabled ? "text-primary" : "text-foreground"
            }`}
            aria-label="Toggle Direct Insert Mode"
            aria-pressed={directInsertEnabled}
          >
            {directInsertEnabled ? (
              <DirectInsertOn className="w-4 h-4" />
            ) : (
              <DirectInsertOff className="w-4 h-4" />
            )}
          </button>
        </Tooltip>

        <Tooltip
          content={`Auto-Space in Combo Mode: ${autoAppendComboSpace ? "On" : "Off"}`}
          placement="bottom"
        >
          <button
            type="button"
            onClick={onToggleAutoAppendComboSpace}
            onFocus={blurOnFocus}
            onMouseDown={blurAfterClick}
            className={`${NAV_ICON_BUTTON_CLASS} ${
              autoAppendComboSpace ? "text-primary" : "text-foreground"
            }`}
            aria-label="Toggle Auto-Space"
            aria-pressed={autoAppendComboSpace}
          >
            {autoAppendComboSpace ? (
              <AutoSpaceOn className="w-4 h-4" />
            ) : (
              <AutoSpaceOff className="w-4 h-4" />
            )}
          </button>
        </Tooltip>

        <Tooltip
          content={`Content Tooltip: ${contentItemTooltipEnabled ? "On" : "Off"}`}
          placement="bottom"
        >
          <button
            type="button"
            onClick={onToggleContentItemTooltip}
            onFocus={blurOnFocus}
            onMouseDown={blurAfterClick}
            className={`${NAV_ICON_BUTTON_CLASS} ${
              contentItemTooltipEnabled ? "text-primary" : "text-foreground"
            }`}
            aria-label="Toggle Content Tooltip"
            aria-pressed={contentItemTooltipEnabled}
          >
            {contentItemTooltipEnabled ? (
              <ContentTooltipOn className="w-4 h-4" />
            ) : (
              <ContentTooltipOff className="w-4 h-4" />
            )}
          </button>
        </Tooltip>

        <Tooltip content={`Window Mode: ${getWindowBehaviorLabel()}`} placement="bottom">
          <button
            type="button"
            onClick={handleWindowBehaviorToggle}
            onFocus={blurOnFocus}
            onMouseDown={blurAfterClick}
            className={`${NAV_ICON_BUTTON_CLASS} text-foreground`}
            aria-label="Toggle Window Mode"
          >
            {getWindowBehaviorIcon()}
          </button>
        </Tooltip>

        <Tooltip
          content={`Theme: ${theme === "light" ? "Light" : theme === "dark" ? "Dark" : "System"}`}
          placement="bottom"
        >
          <button
            type="button"
            onClick={handleThemeToggle}
            onFocus={blurOnFocus}
            onMouseDown={blurAfterClick}
            className={`${NAV_ICON_BUTTON_CLASS} text-foreground`}
            aria-label="Toggle Theme"
          >
            {getThemeIcon()}
          </button>
        </Tooltip>

        <Tooltip content="User Guide" placement="bottom">
          <button
            type="button"
            onClick={onUserGuideClick}
            onFocus={blurOnFocus}
            onMouseDown={blurAfterClick}
            className={`${NAV_ICON_BUTTON_CLASS} text-foreground`}
            aria-label="Open User Guide"
          >
            <UserGuide className="w-4 h-4" />
          </button>
        </Tooltip>

        <Tooltip content="Settings" placement="bottom">
          <button
            type="button"
            onClick={onOpenSettings}
            onFocus={blurOnFocus}
            onMouseDown={blurAfterClick}
            className={`${NAV_ICON_BUTTON_CLASS} text-foreground`}
            aria-label="Open Settings Center"
          >
            <Settings className="w-4 h-4" />
          </button>
        </Tooltip>

        <Tooltip
          content={isPremium ? "License Status (Pro Activated)" : "License Status (Free)"}
          placement="bottom"
        >
          <button
            type="button"
            onClick={onLicenseClick}
            onFocus={blurOnFocus}
            onMouseDown={blurAfterClick}
            className={`${NAV_ICON_BUTTON_CLASS} text-foreground`}
            aria-label="License Status"
          >
            {isPremium ? (
              <CrownIcon className="w-4 h-4 text-primary" />
            ) : (
              <KeyIcon className="w-4 h-4" />
            )}
          </button>
        </Tooltip>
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
      aria-label="Toggle Theme"
      title={`Current Theme: ${theme === "light" ? "Light" : theme === "dark" ? "Dark" : "System"}`}
    >
      {getThemeIcon()}
    </button>
  );
};
