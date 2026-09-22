/**
 * App Component
 * PressInsert main app entry point — handles initialization, data loading,
 * and global side effects. Delegates all UI rendering to AppShell.
 */

import { useEffect } from "react";
import { useI18n } from "./i18n";
import { LoadingState } from "./components/LoadingState";
import { Onboarding } from "./components/Onboarding";
import { AppShell } from "./AppShell";
import { useAppInitialization } from "./hooks/useAppInitialization";
import { useDataLoader } from "./hooks/useDataLoader";
import { useOnboarding } from "./hooks/useOnboarding";
import { useThemeSync } from "./store";

const App = () => {
  const { t } = useI18n();

  // ========================================================================
  // Init / data loading
  // ========================================================================

  useAppInitialization();
  const { isLoading: isDataLoading, error: dataLoadError, retry: retryDataLoad } = useDataLoader();
  const { showOnboarding, dismiss: dismissOnboarding } = useOnboarding();

  // ========================================================================
  // Global side effects
  // ========================================================================

  useThemeSync();

  useEffect(() => {
    const handleContextMenu = (event: MouseEvent) => {
      event.preventDefault();
    };
    window.addEventListener("contextmenu", handleContextMenu);
    return () => window.removeEventListener("contextmenu", handleContextMenu);
  }, []);

  // ========================================================================
  // Render
  // ========================================================================

  if (isDataLoading) {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center">
        <LoadingState type="spinner" message={t("loading.spinner")} />
      </div>
    );
  }

  if (dataLoadError) {
    return (
      <div className="min-h-screen bg-background flex flex-col items-center justify-center gap-4 p-4 text-center">
        <p className="text-foreground">{dataLoadError}</p>
        <button
          type="button"
          onClick={() => void retryDataLoad()}
          className="p-4 bg-secondary text-lg uppercase text-foreground rounded-xl hover:bg-primary transition-colors duration-200 perfect-flat"
        >
          {t("common.retry")}
        </button>
      </div>
    );
  }

  if (showOnboarding) {
    return (
      <div className="min-h-screen bg-background flex">
        <Onboarding onComplete={dismissOnboarding} />
      </div>
    );
  }

  return <AppShell />;
};

export default App;
