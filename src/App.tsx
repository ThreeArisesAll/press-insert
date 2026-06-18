/**
 * App Component
 * PressInsert main app entry point — handles initialization, data loading,
 * and global side effects. Delegates all UI rendering to AppShell.
 */

import { useEffect, useState } from "react";
import { useI18n } from "./i18n";
import { LoadingState } from "./components/LoadingState";
import { Onboarding } from "./components/Onboarding";
import { AppShell } from "./AppShell";
import { useAppInitialization } from "./hooks/useAppInitialization";
import { useDataLoader } from "./hooks/useDataLoader";
import { useOnboarding } from "./hooks/useOnboarding";
import { useThemeSync } from "./store";
import { isTauriEnvironment } from "./utils/tauriEnvironment";

const App = () => {
  const { t } = useI18n();

  // ========================================================================
  // Init / data loading
  // ========================================================================

  useAppInitialization();
  const { isLoading: isDataLoading, error: dataLoadError } = useDataLoader();
  const [isLoading, setIsLoading] = useState(true);
  const { showOnboarding, dismiss: dismissOnboarding } = useOnboarding();

  useEffect(() => {
    const timer = setTimeout(() => setIsLoading(false), 500);
    return () => clearTimeout(timer);
  }, []);

  // ========================================================================
  // Global side effects
  // ========================================================================

  useThemeSync();

  useEffect(() => {
    if (!isTauriEnvironment()) return;
    const handleContextMenu = (event: MouseEvent) => {
      event.preventDefault();
    };
    window.addEventListener("contextmenu", handleContextMenu);
    return () => window.removeEventListener("contextmenu", handleContextMenu);
  }, []);

  // ========================================================================
  // Render
  // ========================================================================

  if (isLoading || isDataLoading) {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center">
        <LoadingState type="spinner" message={dataLoadError ? `Error: ${dataLoadError}` : t("loading.spinner")} />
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
