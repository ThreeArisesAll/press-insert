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

import { initializeThemeFromStore } from "./store";
import { HotkeySettingsProvider } from "./state/HotkeySettingsContext";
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
