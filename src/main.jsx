import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import InsertWindow from "./components/InsertWindow";
import TemplateVariablesWindow from "./components/windows/TemplateVariablesWindow";
import { Capsule } from "./components/Capsule";
import { QaPanel } from "./pages/QaPanel";
import { LessComputerPanel } from "./pages/LessComputerPanel";
import { LessComputerGlow } from "./pages/LessComputerGlow";
import { I18nProvider } from "./i18n";
import "@fontsource-variable/outfit";
import "@fontsource-variable/space-grotesk";
import "./index.css";

// Initialize theme from app store persistence before rendering to prevent flash
import { initializeThemeFromStore, useNotificationStore, useTemplateVariablesStore } from "./store";
import { isTauriEnvironment } from "./utils/tauriEnvironment";
import { HotkeySettingsProvider } from "./state/HotkeySettingsContext";
initializeThemeFromStore();

// ── Window routing ───────────────────────────────────────────────────────────
// Tauri conf defines 5 windows; `?window=` parameter selects the component:
//   main              → press-insert clipboard manager (App + InsertWindow)
//   capsule           → OpenLess recording status capsule
//   qa                → OpenLess selection-ask QA panel
//   less-computer     → OpenLess voice agent chat overlay
//   less-computer-glow→ OpenLess fullscreen glow effect (macOS only)
//
// Also supports legacy `?view=template-variables` for the detached template
// variables window.

const params = new URLSearchParams(window.location.search);
const windowParam = params.get("window");
const currentView = params.get("view");
const isTemplateVariablesView = currentView === "template-variables";

if (isTauriEnvironment() && !isTemplateVariablesView) {
  useTemplateVariablesStore.getState().setDialogMode("detached");
}

// Render the correct component based on the window parameter.
function resolveWindowComponent() {
  switch (windowParam) {
    case "capsule":
      return <Capsule />;
    case "qa":
      return <QaPanel />;
    case "less-computer":
      return <LessComputerPanel />;
    case "less-computer-glow":
      return <LessComputerGlow />;
    default:
      // Template variables detached window or the main press-insert UI.
      if (isTemplateVariablesView) {
        return <TemplateVariablesWindow />;
      }
      // Main window: clipboard management + voice settings accessible via
      // HotkeySettingsProvider → SettingsCenterModal.
      return (
        <HotkeySettingsProvider>
          <InsertWindow
            onContentInserted={(message, needsManualPaste) => {
              if (needsManualPaste) {
                useNotificationStore
                  .getState()
                  .enqueue({
                    message: message || "Manual paste required. Press your configured paste shortcut to paste.",
                    type: "info",
                  });
              }
            }}
          >
            <App />
          </InsertWindow>
        </HotkeySettingsProvider>
      );
  }
}

const RootWrapper = import.meta.env.DEV ? React.Fragment : React.StrictMode;

ReactDOM.createRoot(document.getElementById("root")).render(
  <I18nProvider>
    <RootWrapper>{resolveWindowComponent()}</RootWrapper>
  </I18nProvider>,
);
