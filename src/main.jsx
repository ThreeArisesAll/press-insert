import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import InsertWindow from "./components/InsertWindow";
import TemplateVariablesWindow from "./components/windows/TemplateVariablesWindow";
import { Capsule } from "./components/Capsule";
import { QaPanel } from "./pages/QaPanel";
import { I18nProvider } from "./i18n";
import "@fontsource-variable/outfit";
import "@fontsource-variable/space-grotesk";
import "./index.css";

// Initialize theme from app store persistence before rendering to prevent flash
import { initializeThemeFromStore, useNotificationStore, useTemplateVariablesStore } from "./store";
import { isTauriEnvironment } from "./utils/tauriEnvironment";
import { HotkeySettingsProvider } from "./state/HotkeySettingsContext";
initializeThemeFromStore();

// Block non-printable insertText events that wry's WKWebView emits for arrow
// keys at text boundaries (wry#1175 regression). At boundaries, keyDown:
// falls through to interpretKeyEvents: → insertText: with C0 control chars
// (U+001C=Left, U+001D=Right) which appear as tofu in the input. Up/Down
// arrows are unaffected because their move selectors have no insertText
// fallback. This listener blocks insertText carrying single non-printable
// control (U+0000-U+001F) or PUA (U+E000-U+F8FF) characters, leaving normal
// text entry and cursor movement untouched.
document.addEventListener(
  "beforeinput",
  (e) => {
    if (e.inputType !== "insertText") return;
    const data = e.data;
    if (typeof data !== "string" || data.length !== 1) return;
    const code = data.codePointAt(0);
    if (code <= 0x001f || (code >= 0xe000 && code <= 0xf8ff)) {
      e.preventDefault();
    }
  },
  true,
);

// ── Window routing ───────────────────────────────────────────────────────────
// Tauri conf defines windows; `?window=` parameter selects the component:
//   main              → press-insert clipboard manager (App + InsertWindow)
//   capsule           → recording status capsule
//   qa                → selection-ask QA panel
//
// Also supports legacy `?view=template-variables` for the detached template
// variables window.

const params = new URLSearchParams(window.location.search);
const windowParam = params.get("window");
const currentView = params.get("view");
const isTemplateVariablesView = currentView === "template-variables";

if (windowParam === "capsule") {
  document.documentElement.style.backgroundColor = "transparent";
  document.body.style.backgroundColor = "transparent";
}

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
