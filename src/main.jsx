import ReactDOM from "react-dom/client";
import App from "./App";
import InsertWindow from "./components/InsertWindow";
import TemplateVariablesWindow from "./components/TemplateVariablesWindow";
import { Capsule } from "./components/Capsule";
import { AudioCueListener } from "./components/AudioCue";
import { QaPanel } from "./pages/QaPanel";
import { I18nProvider } from "./i18n";
import "@fontsource-variable/outfit";
import "@fontsource-variable/space-grotesk";
import "./index.css";

import { initializeThemeFromStore } from "./store";
import { HotkeySettingsProvider } from "./state/HotkeySettingsContext";

/**
 * In production builds, block all known keyboard shortcuts and native context
 * menu entries that open browser DevTools / Web Inspector.
 *
 * Tauri's release build already disables the DevTools API at the WebView level
 * (no `devtools` Cargo feature, wry sets AreDevToolsEnabled=false /
 * developerExtrasEnabled=NO). This function provides defense-in-depth against
 * keyboard shortcuts and platform-specific context-menu "Inspect" entries that
 * may still be reachable on some WebView versions.
 *
 * Custom context menus (ContentItemContextMenu etc.) are unaffected — they
 * listen to the same `contextmenu` event in JavaScript and render their own UI.
 * Native menu is only suppressed for non-editable areas; input/textarea fields
 * keep the native menu for cut/copy/paste convenience.
 */
function blockDevToolsInProduction() {
  if (!import.meta.env.PROD) return;

  document.addEventListener(
    "keydown",
    (e) => {
      const key = e.key.toLowerCase();
      // F12 — toggle DevTools (all platforms)
      if (e.key === "F12") {
        e.preventDefault();
        return;
      }
      // Ctrl+Shift+I/J/C (Windows/Linux) — DevTools / Console / Inspect
      if (e.ctrlKey && e.shiftKey && (key === "i" || key === "j" || key === "c")) {
        e.preventDefault();
        return;
      }
      // Cmd+Opt+I/J/C (macOS) — Web Inspector / Console / Inspect
      if (e.metaKey && e.altKey && (key === "i" || key === "j" || key === "c")) {
        e.preventDefault();
        return;
      }
      // Ctrl+U — view page source
      if (e.ctrlKey && key === "u") {
        e.preventDefault();
        return;
      }
    },
    true, // capture phase — intercept before app-level handlers
  );

  // Block native context menu outside editable elements to prevent any
  // "Inspect Element" entry from appearing. Custom JS context menus still
  // work because preventDefault only suppresses the native menu, not the
  // event propagation that triggers custom menu components.
  document.addEventListener(
    "contextmenu",
    (e) => {
      const target = e.target;
      if (
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement ||
        (target instanceof HTMLElement && target.isContentEditable)
      ) {
        return; // allow native menu for copy/cut/paste in text fields
      }
      e.preventDefault();
    },
    true, // capture phase
  );
}

blockDevToolsInProduction();
initializeThemeFromStore();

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

const params = new URLSearchParams(window.location.search);
const windowParam = params.get("window");
const currentView = params.get("view");
const isTemplateVariablesView = currentView === "template-variables";

if (windowParam === "capsule") {
  document.documentElement.style.backgroundColor = "transparent";
  document.body.style.backgroundColor = "transparent";
}

if (windowParam === "qa") {
  document.documentElement.style.backgroundColor = "transparent";
  document.body.style.backgroundColor = "transparent";
  document.documentElement.style.overflow = "hidden";
  document.body.style.overflow = "hidden";
}

function resolveWindowComponent() {
  switch (windowParam) {
    case "capsule":
      return <Capsule />;
    case "qa":
      return <QaPanel />;
    default:
      if (isTemplateVariablesView) {
        return <TemplateVariablesWindow />;
      }
      return (
        <HotkeySettingsProvider>
          <AudioCueListener />
          <InsertWindow>
            <App />
          </InsertWindow>
        </HotkeySettingsProvider>
      );
  }
}

// ponytail: RootWrapper removed — DEV used Fragment, PROD used StrictMode (no-op),
// so StrictMode was never active. Re-add <React.StrictMode> in dev if double-invoke checks are wanted.
ReactDOM.createRoot(document.getElementById("root")).render(<I18nProvider>{resolveWindowComponent()}</I18nProvider>);
