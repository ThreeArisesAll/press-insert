import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import InsertWindow from "./components/InsertWindow";
import TemplateVariablesWindow from "./components/windows/TemplateVariablesWindow";
import { I18nProvider } from "./i18n";
import "@fontsource-variable/outfit";
import "@fontsource-variable/space-grotesk";
import "./index.css";

// Initialize theme from app store persistence before rendering to prevent flash
import { initializeThemeFromStore, useNotificationStore, useTemplateVariablesStore } from "./store";
import { isTauriEnvironment } from "./utils/tauriEnvironment";
initializeThemeFromStore();

const currentView = new URLSearchParams(window.location.search).get("view");
const isTemplateVariablesView = currentView === "template-variables";

if (isTauriEnvironment() && !isTemplateVariablesView) {
  useTemplateVariablesStore.getState().setDialogMode("detached");
}

const RootWrapper = import.meta.env.DEV ? React.Fragment : React.StrictMode;

ReactDOM.createRoot(document.getElementById("root")).render(
  <I18nProvider>
    <RootWrapper>
      {isTemplateVariablesView ? (
        <TemplateVariablesWindow />
      ) : (
        <InsertWindow
          onContentInserted={(message, needsManualPaste) => {
            if (needsManualPaste) {
              useNotificationStore.getState().enqueue({
                message:
                  message ||
                  "Manual paste required. Press your configured paste shortcut to paste.",
                type: "info",
              });
            }
          }}
        >
          <App />
        </InsertWindow>
      )}
    </RootWrapper>
  </I18nProvider>,
);
