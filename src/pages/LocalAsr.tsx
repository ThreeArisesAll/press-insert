// LocalAsr.tsx — Local ASR model management page.
//
// Features:
//  - Storage path management
//  - Foundry Local Whisper model management (Windows only)
//  - sherpa-onnx model management (Windows only)
//  - Listens to `sherpa-onnx-asr-download-progress` events to refresh download progress in real-time

import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { isTauri, setActiveAsrProvider } from "../lib/ipc";
import {
  FOUNDRY_LOCAL_ASR_MODELS,
  SHERPA_ONNX_ASR_MODELS,
  cancelFoundryLocalAsrPrepare,
  cancelSherpaOnnxAsrDownload,
  cancelSherpaOnnxAsrPrepare,
  deleteFoundryLocalAsrModel,
  deleteSherpaOnnxAsrModel,
  downloadSherpaOnnxAsrModel,
  fetchSherpaOnnxAsrRemoteInfo,
  getFoundryLocalAsrModelDir,
  getFoundryLocalAsrCatalog,
  getFoundryLocalAsrStatus,
  getLocalAsrSettings,
  getSherpaOnnxAsrCatalog,
  getSherpaOnnxAsrModelDir,
  getSherpaOnnxAsrStatus,
  prepareFoundryLocalAsr,
  prepareSherpaOnnxAsr,
  releaseFoundryLocalAsr,
  releaseSherpaOnnxAsr,
  revealFoundryLocalAsrModelDir,
  revealLocalAsrModelsRoot,
  revealSherpaOnnxAsrModelDir,
  setLocalAsrModelsBaseDir,
  setFoundryLocalAsrLanguageHint,
  setFoundryLocalAsrModel,
  setFoundryLocalRuntimeSource,
  setLocalAsrMirror,
  setSherpaOnnxAsrLanguageHint,
  setSherpaOnnxAsrModel,
  type FoundryLocalAsrCatalogModel,
  type FoundryLocalAsrLanguageHint,
  type FoundryLocalAsrModelAlias,
  type FoundryLocalAsrStatus,
  type FoundryRuntimeSource,
  type FoundryPrepareProgress,
  type LocalAsrDownloadProgress,
  type LocalAsrSettings,
  type SherpaOnnxAsrStatus,
  type SherpaOnnxCatalogModel,
  type SherpaOnnxLanguageHint,
  type SherpaOnnxModelAlias,
  type SherpaPrepareProgress,
} from "../lib/localAsr";
import { useHotkeySettings } from "../state/HotkeySettingsContext";
import { detectOS } from "../components/WindowChrome";
import { SelectLite } from "../components/ui/SelectLite";
import { Btn, Card, PageHeader, Pill } from "./Atoms";

// Foundry Local Whisper backend is only compiled on Windows (foundry_local_sdk is Windows only).
// On non-Windows platforms the runtime is a stub that is always unavailable. The cards, status fetching,
// and event subscriptions on this page must be OS-isolated to avoid macOS users seeing Windows-only UI.
const IS_WINDOWS = detectOS() === "win";

interface RemoteSize {
  totalBytes: number;
  fileCount: number;
  loading: boolean;
  error: string | null;
}

interface LocalAsrProps {
  /// `embedded=true` means embedded as a sub-component in the "Advanced" settings page (Settings → Advanced);
  /// in this case skip outer page padding/height, PageHeader and standalone warning Card — these are determined
  /// by the host AdvancedSection (including unifying warnings into a floating popup at the top of the page).
  /// `embedded=false` (default) preserves the original full-screen page style, used by the standalone "Model Settings"
  /// page entry for v old version — but this entry has been deleted in current code, this branch will be removed together.
  embedded?: boolean;
}

export function LocalAsr({ embedded = false }: LocalAsrProps = {}) {
  const { t } = useTranslation();
  const { prefs, updatePrefs } = useHotkeySettings();
  const [settings, setSettings] = useState<LocalAsrSettings | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [storageBusy, setStorageBusy] = useState(false);
  const [foundryStatus, setFoundryStatus] = useState<FoundryLocalAsrStatus | null>(null);
  const [foundryCatalog, setFoundryCatalog] = useState<FoundryLocalAsrCatalogModel[]>([]);
  const [selectedFoundryAlias, setSelectedFoundryAlias] = useState<FoundryLocalAsrModelAlias>("whisper-small");
  const [foundryBusy, setFoundryBusy] = useState<"enable" | "prepare" | "release" | "delete" | "reveal" | null>(null);
  const [foundryProgress, setFoundryProgress] = useState<FoundryPrepareProgress | null>(null);
  const [foundryCancelRequested, setFoundryCancelRequested] = useState(false);
  const [foundryModelDir, setFoundryModelDir] = useState<{ alias: FoundryLocalAsrModelAlias; dir: string } | null>(
    null,
  );
  const [sherpaStatus, setSherpaStatus] = useState<SherpaOnnxAsrStatus | null>(null);
  const [sherpaCatalog, setSherpaCatalog] = useState<SherpaOnnxCatalogModel[]>([]);
  const [selectedSherpaAlias, setSelectedSherpaAlias] = useState<SherpaOnnxModelAlias>("sense-voice-small-zh");
  const [sherpaBusy, setSherpaBusy] = useState<
    "enable" | "prepare" | "download" | "release" | "delete" | "reveal" | null
  >(null);
  const [sherpaProgress, setSherpaProgress] = useState<SherpaPrepareProgress | null>(null);
  const [sherpaDownloadProgress, setSherpaDownloadProgress] = useState<Record<string, LocalAsrDownloadProgress>>({});
  const [sherpaRemoteSizes, setSherpaRemoteSizes] = useState<Record<string, RemoteSize>>({});
  const [sherpaCancelRequested, setSherpaCancelRequested] = useState(false);
  const [sherpaDownloadCancelRequested, setSherpaDownloadCancelRequested] = useState(false);
  const [sherpaModelDir, setSherpaModelDir] = useState("");
  const foundryRefreshTimer = useRef<number | null>(null);
  const sherpaRefreshTimer = useRef<number | null>(null);
  const sherpaDownloadRefreshTimer = useRef<number | null>(null);
  const foundrySelectionDirty = useRef(false);
  const selectedFoundryAliasRef = useRef<FoundryLocalAsrModelAlias>("whisper-small");
  const sherpaSelectionDirty = useRef(false);
  const sherpaAnchorRef = useRef<HTMLDivElement>(null);
  const scrollGuard = useRef<{ scroller: HTMLElement; top: number } | null>(null);
  const scrollGuardTimer = useRef<number | null>(null);
  const scrollGuardCleanup = useRef<(() => void) | null>(null);

  const restoreScrollGuard = () => {
    const guard = scrollGuard.current;
    if (!guard) return;
    if (guard.scroller.scrollTop !== guard.top) {
      guard.scroller.scrollTop = guard.top;
    }
  };

  const scheduleScrollGuardRestore = () => {
    window.setTimeout(restoreScrollGuard, 0);
    window.setTimeout(restoreScrollGuard, 80);
    window.setTimeout(restoreScrollGuard, 200);
    window.requestAnimationFrame(() => {
      restoreScrollGuard();
      window.requestAnimationFrame(restoreScrollGuard);
    });
  };

  const activateScrollGuard = () => {
    if (scrollGuardCleanup.current) scrollGuardCleanup.current();
    const scroller = sherpaAnchorRef.current?.closest(".pi-thinscroll") as HTMLElement | null;
    if (!scroller) return;
    scrollGuard.current = { scroller, top: scroller.scrollTop };
    scheduleScrollGuardRestore();

    const deactivate = () => {
      scrollGuard.current = null;
      scroller.removeEventListener("wheel", deactivate);
      scroller.removeEventListener("pointerdown", deactivate);
      if (scrollGuardTimer.current) {
        window.clearTimeout(scrollGuardTimer.current);
        scrollGuardTimer.current = null;
      }
      scrollGuardCleanup.current = null;
    };
    scrollGuardCleanup.current = deactivate;
    scroller.addEventListener("wheel", deactivate, { once: true, passive: true });
    scroller.addEventListener("pointerdown", deactivate, { once: true });
    if (scrollGuardTimer.current) window.clearTimeout(scrollGuardTimer.current);
    scrollGuardTimer.current = window.setTimeout(deactivate, 10_000);
  };

  useLayoutEffect(() => {
    restoreScrollGuard();
  });

  const preserveEmbeddedScroll = (element: Element | null) => {
    const scroller = element?.closest(".pi-thinscroll") as HTMLElement | null;
    if (!scroller) return () => undefined;
    const top = scroller.scrollTop;
    return () => {
      window.requestAnimationFrame(() => {
        scroller.scrollTop = top;
      });
    };
  };

  const setCurrentFoundryAlias = (alias: FoundryLocalAsrModelAlias) => {
    if (selectedFoundryAliasRef.current !== alias) {
      setFoundryModelDir(null);
    }
    selectedFoundryAliasRef.current = alias;
    setSelectedFoundryAlias(alias);
  };

  const refreshFoundryStatus = async () => {
    try {
      const status = await getFoundryLocalAsrStatus();
      setFoundryStatus(status);
      if (!foundrySelectionDirty.current && isFoundryAlias(status.activeModel)) {
        setCurrentFoundryAlias(status.activeModel);
        void refreshFoundryModelDir(status.activeModel);
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      setFoundryStatus({
        providerId: "foundry-local-whisper",
        available: false,
        runtimeReady: false,
        runtimeSource: selectedFoundryRuntimeSource,
        activeModel: selectedFoundryAlias,
        loadedModelId: null,
        endpoint: null,
        error: message,
      });
    }
  };

  const refreshFoundryCatalog = async () => {
    try {
      const catalog = await getFoundryLocalAsrCatalog();
      setFoundryCatalog(catalog);
    } catch (err) {
      console.warn("[localAsr] Foundry catalog query failed", err);
    }
  };

  const refreshFoundryModelDir = async (modelAlias: FoundryLocalAsrModelAlias) => {
    try {
      const dir = await getFoundryLocalAsrModelDir(modelAlias);
      setFoundryModelDir((current) => {
        if (selectedFoundryAliasRef.current !== modelAlias) {
          return current;
        }
        if (current?.alias === modelAlias && current.dir === dir) {
          return current;
        }
        return { alias: modelAlias, dir };
      });
    } catch (err) {
      console.warn("[localAsr] Foundry model dir query failed", err);
      setFoundryModelDir((current) =>
        selectedFoundryAliasRef.current === modelAlias && current?.alias === modelAlias ? null : current,
      );
    }
  };

  const refreshSherpaStatus = async () => {
    try {
      const status = await getSherpaOnnxAsrStatus();
      setSherpaStatus(status);
      if (!sherpaSelectionDirty.current && isSherpaAlias(status.activeModel)) {
        setSelectedSherpaAlias(status.activeModel);
        void refreshSherpaModelDir(status.activeModel);
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      setSherpaStatus({
        providerId: "sherpa-onnx-local",
        available: false,
        runtimeReady: false,
        activeModel: selectedSherpaAlias,
        loadedModelId: null,
        error: message,
      });
    }
  };

  const refreshSherpaCatalog = async () => {
    try {
      const catalog = await getSherpaOnnxAsrCatalog();
      setSherpaCatalog(catalog);
    } catch (err) {
      console.warn("[localAsr] Sherpa catalog query failed", err);
    }
  };

  const refreshSherpaModelDir = async (modelAlias: string) => {
    try {
      const dir = await getSherpaOnnxAsrModelDir(modelAlias);
      setSherpaModelDir((current) => (current === dir ? current : dir));
    } catch (err) {
      console.warn("[localAsr] Sherpa model dir query failed", err);
    }
  };

  const refresh = async () => {
    try {
      setError(null);
      const s = await getLocalAsrSettings();
      setSettings(s);
      if (IS_WINDOWS) {
        void refreshFoundryStatus();
        void refreshFoundryCatalog();
        void refreshFoundryModelDir(selectedFoundryAlias);
        void refreshSherpaStatus();
        void refreshSherpaCatalog();
        void refreshSherpaModelDir(selectedSherpaAlias);
        void Promise.all(SHERPA_ONNX_ASR_MODELS.map((m) => ensureSherpaRemoteSize(m.alias, s.mirror)));
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const ensureSherpaRemoteSize = async (modelAlias: string, mirror: string) => {
    setSherpaRemoteSizes((prev) => {
      if (prev[modelAlias] && !prev[modelAlias].error) return prev;
      return { ...prev, [modelAlias]: { totalBytes: 0, fileCount: 0, loading: true, error: null } };
    });
    try {
      const info = await fetchSherpaOnnxAsrRemoteInfo(modelAlias, mirror);
      setSherpaRemoteSizes((prev) => ({
        ...prev,
        [modelAlias]: { totalBytes: info.totalBytes, fileCount: info.files.length, loading: false, error: null },
      }));
    } catch (e) {
      setSherpaRemoteSizes((prev) => ({
        ...prev,
        [modelAlias]: {
          totalBytes: 0,
          fileCount: 0,
          loading: false,
          error: e instanceof Error ? e.message : String(e),
        },
      }));
    }
  };

  useEffect(() => {
    void refresh();
    return () => {
      if (scrollGuardCleanup.current) scrollGuardCleanup.current();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // After mirror change, re-fetch remote sizes once (different mirrors return the same size values
  // but with different request paths — force refresh on mirror switch so user can verify the new source is accessible).
  useEffect(() => {
    if (!settings) return;
    setSherpaRemoteSizes({});
    if (IS_WINDOWS) {
      void Promise.all(SHERPA_ONNX_ASR_MODELS.map((m) => ensureSherpaRemoteSize(m.alias, settings.mirror)));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settings?.mirror]);

  useEffect(() => {
    if (!isTauri || !IS_WINDOWS) return;
    let unlisten: undefined | (() => void);
    let cancelled = false;
    (async () => {
      const { listen } = await import("@tauri-apps/api/event");
      const off = await listen<FoundryPrepareProgress>("foundry-local-asr-prepare-progress", (e) => {
        const payload = e.payload;
        setFoundryProgress(payload);
        if (payload.phase === "finished" || payload.phase === "failed") {
          if (foundryRefreshTimer.current) window.clearTimeout(foundryRefreshTimer.current);
          foundryRefreshTimer.current = window.setTimeout(() => {
            void refreshFoundryStatus();
            void refreshFoundryCatalog();
          }, 200);
        }
      });
      if (cancelled) {
        off();
      } else {
        unlisten = off;
      }
    })().catch((err) => console.warn("[localAsr] Foundry prepare subscribe failed", err));
    return () => {
      cancelled = true;
      if (unlisten) unlisten();
      if (foundryRefreshTimer.current) window.clearTimeout(foundryRefreshTimer.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!isTauri || !IS_WINDOWS) return;
    let unlisten: undefined | (() => void);
    let cancelled = false;
    (async () => {
      const { listen } = await import("@tauri-apps/api/event");
      const off = await listen<SherpaPrepareProgress>("sherpa-onnx-asr-prepare-progress", (e) => {
        const payload = e.payload;
        setSherpaProgress(payload);
        if (payload.phase === "finished" || payload.phase === "failed") {
          if (sherpaRefreshTimer.current) window.clearTimeout(sherpaRefreshTimer.current);
          sherpaRefreshTimer.current = window.setTimeout(() => {
            void refreshSherpaStatus();
            void refreshSherpaCatalog();
          }, 200);
        }
      });
      if (cancelled) {
        off();
      } else {
        unlisten = off;
      }
    })().catch((err) => console.warn("[localAsr] Sherpa prepare subscribe failed", err));
    return () => {
      cancelled = true;
      if (unlisten) unlisten();
      if (sherpaRefreshTimer.current) window.clearTimeout(sherpaRefreshTimer.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!isTauri || !IS_WINDOWS) return;
    let unlisten: undefined | (() => void);
    let cancelled = false;
    (async () => {
      const { listen } = await import("@tauri-apps/api/event");
      const off = await listen<LocalAsrDownloadProgress>("sherpa-onnx-asr-download-progress", (e) => {
        const payload = e.payload;
        setSherpaDownloadProgress((prev) => ({ ...prev, [payload.modelId]: payload }));
        if (payload.phase === "finished" || payload.phase === "cancelled" || payload.phase === "failed") {
          setSherpaBusy((current) => (current === "download" ? null : current));
          setSherpaDownloadCancelRequested(false);
          if (sherpaDownloadRefreshTimer.current) {
            window.clearTimeout(sherpaDownloadRefreshTimer.current);
          }
          sherpaDownloadRefreshTimer.current = window.setTimeout(() => {
            void refreshSherpaStatus();
            void refreshSherpaCatalog();
            void refreshSherpaModelDir(payload.modelId);
          }, 200);
        }
      });
      if (cancelled) {
        off();
      } else {
        unlisten = off;
      }
    })().catch((err) => console.warn("[localAsr] Sherpa download subscribe failed", err));
    return () => {
      cancelled = true;
      if (unlisten) unlisten();
      if (sherpaDownloadRefreshTimer.current) window.clearTimeout(sherpaDownloadRefreshTimer.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const applyModelsBaseDir = async (modelsBaseDir: string | null) => {
    setStorageBusy(true);
    try {
      setError(null);
      const next = await setLocalAsrModelsBaseDir(modelsBaseDir);
      setSettings((current) =>
        current ? { ...current, modelsBaseDir: next.modelsBaseDir, modelsRootDir: next.modelsRootDir } : current,
      );
      await refresh();
      void refreshFoundryModelDir(selectedFoundryAlias);
      void refreshSherpaModelDir(selectedSherpaAlias);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setStorageBusy(false);
    }
  };

  const handleChooseModelsBaseDir = async () => {
    if (!isTauri) {
      await applyModelsBaseDir("~/PressInsertModels");
      return;
    }
    const { open } = await import("@tauri-apps/plugin-dialog");
    const picked = await open({ directory: true, multiple: false, title: t("localAsr.storageChooseTitle") });
    if (!picked || Array.isArray(picked)) return;
    if (!window.confirm(t("localAsr.storageChangeConfirm", { path: picked }))) {
      return;
    }
    await applyModelsBaseDir(picked);
  };

  const handleResetModelsBaseDir = async () => {
    if (!window.confirm(t("localAsr.storageResetConfirm", { path: settings?.modelsRootDir ?? "" }))) {
      return;
    }
    await applyModelsBaseDir(null);
  };

  const handleRevealModelsRoot = async () => {
    try {
      setError(null);
      await revealLocalAsrModelsRoot();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const syncFoundryPrefs = async (modelAlias: FoundryLocalAsrModelAlias, enableProvider: boolean) => {
    await updatePrefs((current) => {
      const nextProvider = enableProvider ? "foundry-local-whisper" : current.activeAsrProvider;
      if (current.activeAsrProvider === nextProvider && current.foundryLocalAsrModel === modelAlias) {
        return current;
      }
      return { ...current, activeAsrProvider: nextProvider, foundryLocalAsrModel: modelAlias };
    });
  };

  const handleFoundryLanguageChange = async (languageHint: FoundryLocalAsrLanguageHint, restoreScroll?: () => void) => {
    try {
      setError(null);
      await setFoundryLocalAsrLanguageHint(languageHint);
      await updatePrefs((current) =>
        current.foundryLocalAsrLanguageHint === languageHint ?
          current
        : { ...current, foundryLocalAsrLanguageHint: languageHint },
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      restoreScroll?.();
    }
  };

  const handleFoundryRuntimeSourceChange = async (runtimeSource: FoundryRuntimeSource, restoreScroll?: () => void) => {
    try {
      setError(null);
      await setFoundryLocalRuntimeSource(runtimeSource);
      await updatePrefs((current) =>
        current.foundryLocalRuntimeSource === runtimeSource ?
          current
        : { ...current, foundryLocalRuntimeSource: runtimeSource },
      );
      await refreshFoundryStatus();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      restoreScroll?.();
    }
  };

  const handleEnableFoundry = async () => {
    if (!foundryAvailable) return;
    setFoundryBusy("enable");
    try {
      setError(null);
      await setFoundryLocalAsrModel(selectedFoundryAlias);
      await setActiveAsrProvider("foundry-local-whisper");
      await syncFoundryPrefs(selectedFoundryAlias, true);
      foundrySelectionDirty.current = false;
      await refreshFoundryStatus();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setFoundryBusy(null);
    }
  };

  const handlePrepareFoundry = async () => {
    if (!foundryAvailable) return;
    setFoundryBusy("prepare");
    setFoundryCancelRequested(false);
    setFoundryProgress({
      phase: "runtime",
      modelAlias: selectedFoundryAlias,
      label: t("localAsr.foundryPrepareRuntime"),
      percent: 0,
      error: null,
    });
    try {
      setError(null);
      await setFoundryLocalAsrModel(selectedFoundryAlias);
      await syncFoundryPrefs(selectedFoundryAlias, false);
      await prepareFoundryLocalAsr(selectedFoundryAlias);
      foundrySelectionDirty.current = false;
      await refreshFoundryStatus();
      await refreshFoundryCatalog();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      await refreshFoundryStatus();
      await refreshFoundryCatalog();
    } finally {
      setFoundryBusy(null);
      setFoundryCancelRequested(false);
    }
  };

  const handleCancelFoundryPrepare = async () => {
    if (foundryBusy !== "prepare") return;
    setFoundryCancelRequested(true);
    try {
      await cancelFoundryLocalAsrPrepare();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const handleReleaseFoundry = async () => {
    setFoundryBusy("release");
    try {
      setError(null);
      await releaseFoundryLocalAsr();
      await refreshFoundryStatus();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setFoundryBusy(null);
    }
  };

  const handleRevealFoundryDir = async () => {
    setFoundryBusy("reveal");
    try {
      setError(null);
      await revealFoundryLocalAsrModelDir(selectedFoundryAlias);
      await refreshFoundryModelDir(selectedFoundryAlias);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setFoundryBusy(null);
    }
  };

  const handleDeleteFoundry = async () => {
    if (!window.confirm(t("localAsr.deleteConfirm", { name: selectedFoundryDisplayName }))) {
      return;
    }
    setFoundryBusy("delete");
    try {
      setError(null);
      await deleteFoundryLocalAsrModel(selectedFoundryAlias);
      await refreshFoundryStatus();
      await refreshFoundryCatalog();
      await refreshFoundryModelDir(selectedFoundryAlias);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setFoundryBusy(null);
    }
  };

  const syncSherpaPrefs = async (modelAlias: SherpaOnnxModelAlias, enableProvider: boolean) => {
    await updatePrefs((current) => {
      const nextProvider = enableProvider ? "sherpa-onnx-local" : current.activeAsrProvider;
      if (current.activeAsrProvider === nextProvider && current.sherpaOnnxModel === modelAlias) {
        return current;
      }
      return { ...current, activeAsrProvider: nextProvider, sherpaOnnxModel: modelAlias };
    });
  };

  const activateSherpaProvider = async (modelAlias: SherpaOnnxModelAlias) => {
    await setSherpaOnnxAsrModel(modelAlias);
    await setActiveAsrProvider("sherpa-onnx-local");
    await syncSherpaPrefs(modelAlias, true);
    sherpaSelectionDirty.current = false;
  };

  const handleSherpaModelChange = async (alias: SherpaOnnxModelAlias) => {
    activateScrollGuard();
    sherpaSelectionDirty.current = true;
    setSelectedSherpaAlias(alias);
    void refreshSherpaModelDir(alias);
    try {
      setError(null);
      await activateSherpaProvider(alias);
      await refreshSherpaStatus();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const handleSherpaLanguageChange = async (languageHint: SherpaOnnxLanguageHint, restoreScroll?: () => void) => {
    try {
      setError(null);
      await setSherpaOnnxAsrLanguageHint(languageHint);
      await updatePrefs((current) =>
        current.sherpaOnnxLanguageHint === languageHint ?
          current
        : { ...current, sherpaOnnxLanguageHint: languageHint },
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      restoreScroll?.();
    }
  };

  const handleEnableSherpa = async () => {
    if (!sherpaAvailable) return;
    setSherpaBusy("enable");
    try {
      setError(null);
      await activateSherpaProvider(selectedSherpaAlias);
      await refreshSherpaStatus();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setSherpaBusy(null);
    }
  };

  const handlePrepareSherpa = async () => {
    if (!sherpaAvailable) return;
    setSherpaBusy("prepare");
    setSherpaCancelRequested(false);
    setSherpaProgress({
      phase: "model",
      modelAlias: selectedSherpaAlias,
      label: t("localAsr.sherpaPrepareLocalFiles"),
      percent: 0,
      error: null,
    });
    try {
      setError(null);
      await activateSherpaProvider(selectedSherpaAlias);
      await prepareSherpaOnnxAsr(selectedSherpaAlias);
      sherpaSelectionDirty.current = false;
      await refreshSherpaStatus();
      await refreshSherpaCatalog();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      await refreshSherpaStatus();
      await refreshSherpaCatalog();
    } finally {
      setSherpaBusy(null);
      setSherpaCancelRequested(false);
    }
  };

  const handleCancelSherpaPrepare = async () => {
    if (sherpaBusy !== "prepare") return;
    setSherpaCancelRequested(true);
    try {
      await cancelSherpaOnnxAsrPrepare();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const handleReleaseSherpa = async () => {
    setSherpaBusy("release");
    try {
      setError(null);
      await releaseSherpaOnnxAsr();
      await refreshSherpaStatus();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setSherpaBusy(null);
    }
  };

  const handleRevealSherpaDir = async () => {
    setSherpaBusy("reveal");
    try {
      setError(null);
      await revealSherpaOnnxAsrModelDir(selectedSherpaAlias);
      await refreshSherpaModelDir(selectedSherpaAlias);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setSherpaBusy(null);
    }
  };

  const handleDeleteSherpa = async () => {
    if (!window.confirm(t("localAsr.deleteConfirm", { name: selectedSherpaDisplayName }))) {
      return;
    }
    setSherpaBusy("delete");
    try {
      setError(null);
      await deleteSherpaOnnxAsrModel(selectedSherpaAlias);
      setSherpaDownloadProgress((prev) => {
        const next = { ...prev };
        delete next[selectedSherpaAlias];
        return next;
      });
      await refreshSherpaStatus();
      await refreshSherpaCatalog();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setSherpaBusy(null);
    }
  };

  const handleDownloadSherpa = async () => {
    if (!sherpaAvailable) return;
    const modelAlias = selectedSherpaAlias;
    const remoteSize = sherpaRemoteSizes[modelAlias];
    const model = sherpaCatalog.find((item) => item.alias === modelAlias);
    const initialDownloaded = sherpaDownloadProgress[modelAlias]?.bytesDownloaded ?? model?.downloadedBytes ?? 0;
    setSherpaBusy("download");
    setSherpaDownloadCancelRequested(false);
    setSherpaDownloadProgress((prev) => ({
      ...prev,
      [modelAlias]: {
        modelId: modelAlias,
        file: "",
        fileIndex: 0,
        fileCount: remoteSize?.fileCount ?? 0,
        bytesDownloaded: initialDownloaded,
        bytesTotal: remoteSize?.totalBytes ?? 0,
        phase: "started",
        error: null,
      },
    }));
    try {
      setError(null);
      await activateSherpaProvider(modelAlias);
      await downloadSherpaOnnxAsrModel(modelAlias, settings?.mirror);
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      setError(message);
      setSherpaDownloadProgress((prev) => {
        const cur = prev[modelAlias];
        return {
          ...prev,
          [modelAlias]: {
            modelId: modelAlias,
            file: cur?.file ?? "",
            fileIndex: cur?.fileIndex ?? 0,
            fileCount: cur?.fileCount ?? remoteSize?.fileCount ?? 0,
            bytesDownloaded: cur?.bytesDownloaded ?? 0,
            bytesTotal: cur?.bytesTotal ?? remoteSize?.totalBytes ?? 0,
            phase: "failed",
            error: message,
          },
        };
      });
      setSherpaBusy(null);
    }
  };

  const handleCancelSherpaDownload = async () => {
    if (sherpaBusy !== "download") return;
    setSherpaDownloadCancelRequested(true);
    try {
      await cancelSherpaOnnxAsrDownload(selectedSherpaAlias);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setSherpaDownloadCancelRequested(false);
    }
  };

  const handleMirrorChange = async (mirror: string) => {
    try {
      await setLocalAsrMirror(mirror);
      await refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const foundryPlatformAvailable = isWindowsLikePlatform();
  const foundryAvailable =
    foundryStatus?.available === true || (foundryPlatformAvailable && foundryStatus?.available !== false);
  const foundryDefault = prefs?.activeAsrProvider === "foundry-local-whisper";
  const selectedFoundryModel =
    FOUNDRY_LOCAL_ASR_MODELS.find((model) => model.alias === selectedFoundryAlias) ?? FOUNDRY_LOCAL_ASR_MODELS[0];
  const selectedFoundryCatalog = foundryCatalog.find((model) => model.alias === selectedFoundryAlias);
  const selectedFoundryDisplayName = selectedFoundryCatalog?.displayName ?? t(selectedFoundryModel.labelKey);
  const selectedFoundrySizeMb = formatFoundrySizeMb(selectedFoundryCatalog?.fileSizeMb);
  const selectedFoundrySizeLabel =
    selectedFoundrySizeMb ?
      t("localAsr.foundryApproxSizeMb", { mb: selectedFoundrySizeMb })
    : t("localAsr.sizeUnknown");
  const selectedFoundryDownloadLabel =
    selectedFoundryCatalog?.cached ? t("localAsr.downloadedBadge") : t("localAsr.notDownloadedBadge");
  const selectedFoundryLanguageHint = normalizeFoundryLanguageHintForUi(prefs?.foundryLocalAsrLanguageHint ?? "");
  const selectedFoundryRuntimeSource = normalizeFoundryRuntimeSourceForUi(
    prefs?.foundryLocalRuntimeSource ?? foundryStatus?.runtimeSource ?? "auto",
  );
  const foundryPrepareLabel =
    foundryBusy === "prepare" ?
      foundryCancelRequested ? t("localAsr.foundryCancelling")
      : t("localAsr.foundryPreparing")
    : foundryProgress?.phase === "failed" ? t("localAsr.foundryRetryPrepare")
    : t("localAsr.foundryPrepare");
  const sherpaAvailable =
    sherpaStatus?.available === true || (foundryPlatformAvailable && sherpaStatus?.available !== false);
  const sherpaDefault = prefs?.activeAsrProvider === "sherpa-onnx-local";
  const selectedSherpaModel =
    SHERPA_ONNX_ASR_MODELS.find((model) => model.alias === selectedSherpaAlias) ?? SHERPA_ONNX_ASR_MODELS[0];
  const selectedSherpaUsesReleaseArchive = selectedSherpaAlias === "qwen3-asr-0.6b-int8";
  const selectedSherpaMirrorValue =
    selectedSherpaUsesReleaseArchive ? "github-release" : (settings?.mirror ?? "huggingface");
  const selectedSherpaCatalog = sherpaCatalog.find((model) => model.alias === selectedSherpaAlias);
  const selectedSherpaDisplayName = selectedSherpaCatalog?.displayName ?? t(selectedSherpaModel.labelKey);
  const selectedSherpaRemoteSize = sherpaRemoteSizes[selectedSherpaAlias];
  const selectedSherpaDownloadProgress = sherpaDownloadProgress[selectedSherpaAlias];
  const selectedSherpaDownloadedBytes = selectedSherpaCatalog?.downloadedBytes ?? 0;
  const selectedSherpaProgressBytes = selectedSherpaDownloadProgress?.bytesDownloaded ?? 0;
  const selectedSherpaPartialBytes = Math.max(selectedSherpaProgressBytes, selectedSherpaDownloadedBytes);
  const isSherpaDownloading =
    selectedSherpaDownloadProgress?.phase === "started" || selectedSherpaDownloadProgress?.phase === "progress";
  const hasSherpaPartial =
    selectedSherpaCatalog?.cached !== true &&
    selectedSherpaDownloadProgress?.phase !== "finished" &&
    selectedSherpaPartialBytes > 0;
  const selectedSherpaHasLocalFiles = selectedSherpaCatalog?.cached === true || selectedSherpaDownloadedBytes > 0;
  const canDeleteSelectedSherpa = selectedSherpaHasLocalFiles || hasSherpaPartial;
  const showSherpaDownloadProgress =
    isSherpaDownloading || selectedSherpaDownloadProgress?.phase === "failed" || hasSherpaPartial;
  const selectedSherpaDownloadProgressForDisplay =
    selectedSherpaDownloadProgress ??
    (hasSherpaPartial ?
      {
        modelId: selectedSherpaAlias,
        file: "",
        fileIndex: 0,
        fileCount: selectedSherpaRemoteSize?.fileCount ?? 0,
        bytesDownloaded: selectedSherpaDownloadedBytes,
        bytesTotal: selectedSherpaRemoteSize?.totalBytes ?? 0,
        phase: "progress" as const,
        error: null,
      }
    : undefined);
  const selectedSherpaSizeMb = formatFoundrySizeMb(selectedSherpaCatalog?.fileSizeMb);
  const selectedSherpaSizeLabel =
    selectedSherpaRemoteSize?.loading ? t("localAsr.sizeLoading")
    : selectedSherpaRemoteSize?.totalBytes ?
      `${formatBytes(selectedSherpaRemoteSize.totalBytes)} · ${selectedSherpaRemoteSize.fileCount} ${t("localAsr.files")}`
    : selectedSherpaSizeMb ? t("localAsr.foundryApproxSizeMb", { mb: selectedSherpaSizeMb })
    : t("localAsr.sizeUnknown");
  const selectedSherpaDownloadLabel =
    selectedSherpaCatalog?.cached ? t("localAsr.downloadedBadge") : t("localAsr.notDownloadedBadge");
  const selectedSherpaLanguageHint = normalizeSherpaLanguageHintForUi(prefs?.sherpaOnnxLanguageHint ?? "");
  const sherpaModelOptions = useMemo(
    () =>
      SHERPA_ONNX_ASR_MODELS.map((model) => {
        const catalog = sherpaCatalog.find((item) => item.alias === model.alias);
        const remoteSize = sherpaRemoteSizes[model.alias];
        const sizeMb = formatFoundrySizeMb(catalog?.fileSizeMb);
        const sizeLabel =
          remoteSize?.totalBytes ? formatBytes(remoteSize.totalBytes)
          : sizeMb ? t("localAsr.foundryApproxSizeMb", { mb: sizeMb })
          : "";
        return { value: model.alias, label: `${t(model.labelKey)}${sizeLabel ? ` · ${sizeLabel}` : ""}` };
      }),
    [sherpaCatalog, sherpaRemoteSizes, t],
  );
  const sherpaLanguageOptions = useMemo(
    () => [
      { value: "", label: t("localAsr.foundryLanguageAuto") },
      { value: "zh", label: t("localAsr.foundryLanguageZh") },
      { value: "en", label: t("localAsr.foundryLanguageEn") },
      { value: "ja", label: t("localAsr.sherpaLanguageJa") },
      { value: "ko", label: t("localAsr.sherpaLanguageKo") },
      { value: "yue", label: t("localAsr.sherpaLanguageYue") },
    ],
    [t],
  );
  const sherpaPrepareLabel =
    sherpaBusy === "prepare" ?
      sherpaCancelRequested ? t("localAsr.foundryCancelling")
      : t("localAsr.sherpaPreparing")
    : sherpaProgress?.phase === "failed" ? t("localAsr.foundryRetryPrepare")
    : t("localAsr.sherpaPrepare");

  // embedded=true embedded in "Advanced" settings: skip outer page padding/height, PageHeader,
  // and standalone warning Card — AdvancedSection handles its own title, short warning + enabled popup.
  // LocalAsr only outputs the actual function Cards (Foundry / sherpa-onnx model status / model list).
  const Wrapper =
    embedded ?
      (props: { children: ReactNode }) => <>{props.children}</>
    : (props: { children: ReactNode }) => <div className="px-7 pt-5 pb-8 overflow-y-auto h-full">{props.children}</div>;

  return (
    <Wrapper>
      {!embedded && <PageHeader kicker={t("localAsr.kicker")} title={t("localAsr.title")} desc={t("localAsr.desc")} />}

      {!embedded && (
        /* Performance/quality expectation warning — in embedded mode, AdvancedSection renders this itself to avoid duplication. */
        <Card className="mb-4 !bg-amber-200/20">
          <div className="text-[13px] text-foreground leading-[1.6]">⚠️ {t("localAsr.performanceWarning")}</div>
        </Card>
      )}

      <Card className="mb-4">
        <div className="flex flex-col gap-3">
          <div className="flex justify-between gap-4 flex-wrap">
            <div className="min-w-0 flex-[1_1_360px]">
              <div className="text-sm font-bold text-foreground mb-1.5">{t("localAsr.storageTitle")}</div>
              <div className="text-[12.5px] text-foreground leading-[1.6]">
                <div>
                  <span className="text-foreground-variant">{t("localAsr.storageBaseDir")}: </span>
                  <code>{settings?.modelsBaseDir ?? t("localAsr.storageDefault")}</code>
                </div>
                <div>
                  <span className="text-foreground-variant">{t("localAsr.storageModelsRoot")}: </span>
                  <code>{settings?.modelsRootDir ?? "—"}</code>
                </div>
              </div>
            </div>
            <div className="flex gap-2 flex-wrap justify-end content-start">
              <Btn variant="primary" size="sm" disabled={storageBusy} onClick={() => void handleChooseModelsBaseDir()}>
                {storageBusy ? t("common.loading") : t("localAsr.storageChoose")}
              </Btn>
              <Btn
                variant="ghost"
                size="sm"
                disabled={storageBusy || !settings?.modelsBaseDir}
                onClick={() => void handleResetModelsBaseDir()}
              >
                {t("localAsr.storageReset")}
              </Btn>
              <Btn variant="ghost" size="sm" disabled={storageBusy} onClick={() => void handleRevealModelsRoot()}>
                {t("localAsr.storageReveal")}
              </Btn>
            </div>
          </div>
          <div className="text-xs text-foreground-variant leading-[1.55]">{t("localAsr.storageDesc")}</div>
        </div>
      </Card>

      {IS_WINDOWS && (
        <Card className="mb-4">
          <div className="flex flex-col gap-3.5">
            <div className="flex justify-between gap-4 flex-wrap">
              <div className="min-w-0 flex-[1_1_360px]">
                <div className="flex items-center gap-2 mb-1.5 flex-wrap">
                  <div className="text-sm font-bold text-foreground">{t("localAsr.foundryTitle")}</div>
                  {foundryDefault && (
                    <Pill tone="main" size="sm">
                      {t("localAsr.activeBadge")}
                    </Pill>
                  )}
                  <Pill tone={foundryStatus?.available ? "ok" : "outline"} size="sm">
                    {foundryStatus?.available ? t("localAsr.foundryAvailable") : t("localAsr.foundryUnavailable")}
                  </Pill>
                  <Pill tone={foundryStatus?.runtimeReady ? "ok" : "outline"} size="sm">
                    {foundryStatus?.runtimeReady ?
                      t("localAsr.foundryRuntimeReady")
                    : t("localAsr.foundryRuntimeMissing")}
                  </Pill>
                </div>
                <div className="text-[13px] text-foreground-variant leading-[1.55]">{t("localAsr.foundryDesc")}</div>
              </div>
              <div className="flex gap-2.5 flex-wrap justify-end">
                <label className="flex flex-col gap-1 text-[11px] text-foreground-variant">
                  {t("localAsr.foundrySelectedModel")}
                  <select
                    value={selectedFoundryAlias}
                    onChange={(e) => {
                      const restoreScroll = preserveEmbeddedScroll(e.currentTarget);
                      const nextAlias = e.target.value as FoundryLocalAsrModelAlias;
                      foundrySelectionDirty.current = true;
                      setCurrentFoundryAlias(nextAlias);
                      void refreshFoundryModelDir(nextAlias);
                      restoreScroll();
                    }}
                    disabled={foundryBusy !== null}
                    className="text-[13px] px-2.5 py-1.5 rounded-lg border border-foreground/12 bg-surface text-foreground min-w-[260px]"
                  >
                    {FOUNDRY_LOCAL_ASR_MODELS.map((model) => {
                      const catalog = foundryCatalog.find((item) => item.alias === model.alias);
                      const sizeMb = formatFoundrySizeMb(catalog?.fileSizeMb);
                      return (
                        <option key={model.alias} value={model.alias}>
                          {t(model.labelKey)}
                          {sizeMb ? ` · ${t("localAsr.foundryApproxSizeMb", { mb: sizeMb })}` : ""}
                        </option>
                      );
                    })}
                  </select>
                </label>
                <label className="flex flex-col gap-1 text-[11px] text-foreground-variant">
                  {t("localAsr.foundryRuntimeSourceLabel")}
                  <select
                    value={selectedFoundryRuntimeSource}
                    onChange={(e) => {
                      const restoreScroll = preserveEmbeddedScroll(e.currentTarget);
                      void handleFoundryRuntimeSourceChange(e.target.value as FoundryRuntimeSource, restoreScroll);
                    }}
                    disabled={foundryBusy !== null}
                    className="text-[13px] px-2.5 py-1.5 rounded-lg border border-foreground/12 bg-surface text-foreground min-w-[200px]"
                  >
                    <option value="auto">{t("localAsr.foundryRuntimeSourceAuto")}</option>
                    <option value="nuget">{t("localAsr.foundryRuntimeSourceNuget")}</option>
                    <option value="ort-nightly">{t("localAsr.foundryRuntimeSourceOrtNightly")}</option>
                  </select>
                </label>
                <label className="flex flex-col gap-1 text-[11px] text-foreground-variant">
                  {t("localAsr.foundryLanguageLabel")}
                  <select
                    value={selectedFoundryLanguageHint}
                    onChange={(e) => {
                      const restoreScroll = preserveEmbeddedScroll(e.currentTarget);
                      void handleFoundryLanguageChange(e.target.value as FoundryLocalAsrLanguageHint, restoreScroll);
                    }}
                    disabled={foundryBusy !== null}
                    className="text-[13px] px-2.5 py-1.5 rounded-lg border border-foreground/12 bg-surface text-foreground min-w-[132px]"
                  >
                    <option value="">{t("localAsr.foundryLanguageAuto")}</option>
                    <option value="zh">{t("localAsr.foundryLanguageZh")}</option>
                    <option value="en">{t("localAsr.foundryLanguageEn")}</option>
                  </select>
                </label>
              </div>
            </div>

            <div className="text-[12.5px] text-foreground-variant leading-[1.6]">
              <div>
                <span className="text-foreground-variant">{t("localAsr.foundrySelectedModel")}: </span>
                <strong>{selectedFoundryDisplayName}</strong>
                <span>
                  {" "}
                  · {selectedFoundrySizeLabel} · {selectedFoundryDownloadLabel}
                </span>
                <span> · {t(selectedFoundryModel.descKey)}</span>
              </div>
              <div>
                <span className="text-foreground-variant">{t("localAsr.foundryRuntimeSourceLabel")}: </span>
                {t(
                  `localAsr.foundryRuntimeSource${
                    selectedFoundryRuntimeSource === "ort-nightly" ? "OrtNightly"
                    : selectedFoundryRuntimeSource === "nuget" ? "Nuget"
                    : "Auto"
                  }`,
                )}
                <span> · {t("localAsr.foundryRuntimeSourceDesc")}</span>
              </div>
              <div>
                <span className="text-foreground-variant">{t("localAsr.foundryLanguageLabel")}: </span>
                {selectedFoundryLanguageHint ?
                  t(`localAsr.foundryLanguage${selectedFoundryLanguageHint === "zh" ? "Zh" : "En"}`)
                : t("localAsr.foundryLanguageAuto")}
                <span> · {t("localAsr.foundryLanguageDesc")}</span>
              </div>
              <div>
                <span className="text-foreground-variant">{t("localAsr.foundryActiveModel")}: </span>
                {foundryStatus?.activeModel ?? "whisper-small"}
              </div>
              <div>
                <span className="text-foreground-variant">{t("localAsr.modelDir")}: </span>
                <code>{foundryModelDir?.alias === selectedFoundryAlias ? foundryModelDir.dir : "—"}</code>
              </div>
              <div>
                <span className="text-foreground-variant">{t("localAsr.foundryLoadedModel")}: </span>
                {foundryStatus?.loadedModelId ?? t("localAsr.foundryNotLoaded")}
              </div>
              {foundryStatus?.error && (
                <div className="text-destructive">
                  <span>{t("localAsr.foundryError")}: </span>
                  {foundryStatus.error}
                </div>
              )}
            </div>

            {(foundryBusy === "prepare" || foundryProgress) && (
              <FoundryPrepareProgressBlock
                progress={foundryProgress}
                modelCached={selectedFoundryCatalog?.cached === true}
                cancelRequested={foundryCancelRequested}
              />
            )}

            <div className="flex gap-2 flex-wrap">
              <Btn
                variant="main"
                size="sm"
                disabled={foundryBusy !== null || !foundryAvailable}
                onClick={() => void handleEnableFoundry()}
              >
                {foundryBusy === "enable" ? t("localAsr.foundryEnabling") : t("localAsr.foundrySetDefault")}
              </Btn>
              <Btn
                variant="primary"
                size="sm"
                disabled={foundryBusy !== null || !foundryAvailable}
                onClick={() => void handlePrepareFoundry()}
              >
                {foundryPrepareLabel}
              </Btn>
              {foundryBusy === "prepare" && (
                <Btn
                  variant="ghost"
                  size="sm"
                  disabled={foundryCancelRequested}
                  onClick={() => void handleCancelFoundryPrepare()}
                >
                  {foundryCancelRequested ? t("localAsr.foundryCancelRequested") : t("localAsr.foundryCancelPrepare")}
                </Btn>
              )}
              <Btn
                variant="ghost"
                size="sm"
                disabled={foundryBusy !== null || !foundryStatus?.loadedModelId}
                onClick={() => void handleReleaseFoundry()}
              >
                {foundryBusy === "release" ? t("localAsr.foundryReleasing") : t("localAsr.releaseNow")}
              </Btn>
              <Btn
                variant="ghost"
                size="sm"
                disabled={foundryBusy !== null}
                onClick={() => void handleRevealFoundryDir()}
              >
                {foundryBusy === "reveal" ? t("common.loading") : t("localAsr.revealDir")}
              </Btn>
              <Btn variant="ghost" size="sm" disabled={foundryBusy !== null} onClick={() => void handleDeleteFoundry()}>
                {foundryBusy === "delete" ? t("common.loading") : t("localAsr.delete")}
              </Btn>
            </div>
          </div>
        </Card>
      )}

      {IS_WINDOWS && (
        <Card className="mb-4">
          <div
            ref={sherpaAnchorRef}
            onMouseDownCapture={activateScrollGuard}
            onKeyDownCapture={(event) => {
              if (event.key === "Enter" || event.key === " ") {
                activateScrollGuard();
              }
            }}
            className="flex flex-col gap-3.5"
          >
            <div className="flex justify-between gap-4 flex-wrap">
              <div className="min-w-0 flex-[1_1_360px]">
                <div className="flex items-center gap-2 mb-1.5 flex-wrap">
                  <div className="text-sm font-bold text-foreground">{t("localAsr.sherpaTitle")}</div>
                  {sherpaDefault && (
                    <Pill tone="main" size="sm">
                      {t("localAsr.activeBadge")}
                    </Pill>
                  )}
                  <Pill tone={sherpaStatus?.available ? "ok" : "outline"} size="sm">
                    {sherpaStatus?.available ? t("localAsr.foundryAvailable") : t("localAsr.foundryUnavailable")}
                  </Pill>
                  <Pill tone={sherpaStatus?.runtimeReady ? "ok" : "outline"} size="sm">
                    {sherpaStatus?.runtimeReady ? t("localAsr.sherpaRuntimeReady") : t("localAsr.sherpaRuntimeMissing")}
                  </Pill>
                </div>
                <div className="text-[13px] text-foreground-variant leading-[1.55]">{t("localAsr.sherpaDesc")}</div>
              </div>
              <div className="flex gap-2.5 flex-wrap justify-end">
                <label className="flex flex-col gap-1 text-[11px] text-foreground-variant">
                  {t("localAsr.foundrySelectedModel")}
                  <SelectLite
                    value={selectedSherpaAlias}
                    onChange={(value) => {
                      void handleSherpaModelChange(value as SherpaOnnxModelAlias);
                    }}
                    disabled={sherpaBusy !== null}
                    options={sherpaModelOptions}
                    ariaLabel={t("localAsr.foundrySelectedModel")}
                    triggerClassName="!bg-surface !text-[13px] !h-[31px] !min-w-[260px] !border-foreground/12"
                  />
                </label>
                <label className="flex flex-col gap-1 text-[11px] text-foreground-variant">
                  {t("localAsr.foundryLanguageLabel")}
                  <SelectLite
                    value={selectedSherpaLanguageHint}
                    onChange={(value) => {
                      activateScrollGuard();
                      void handleSherpaLanguageChange(value as SherpaOnnxLanguageHint);
                    }}
                    disabled={sherpaBusy !== null}
                    options={sherpaLanguageOptions}
                    ariaLabel={t("localAsr.foundryLanguageLabel")}
                    triggerClassName="!bg-surface !text-[13px] !h-[31px] !min-w-[132px] !border-foreground/12"
                  />
                </label>
                <label className="flex flex-col gap-1 text-[11px] text-foreground-variant">
                  {t("localAsr.mirrorLabel")}
                  <select
                    value={selectedSherpaMirrorValue}
                    onChange={(e) => void handleMirrorChange(e.target.value)}
                    disabled={sherpaBusy !== null || selectedSherpaUsesReleaseArchive}
                    className="text-[13px] h-[31px] px-2.5 rounded-lg border border-foreground/12 bg-surface text-foreground min-w-[200px]"
                  >
                    {selectedSherpaUsesReleaseArchive ?
                      <option value="github-release">{t("localAsr.mirrorGithubRelease")}</option>
                    : <>
                        <option value="huggingface">{t("localAsr.mirrorHuggingface")}</option>
                        <option value="hf-mirror">{t("localAsr.mirrorHfMirror")}</option>
                      </>
                    }
                  </select>
                </label>
              </div>
            </div>

            <div className="text-[12.5px] text-foreground-variant leading-[1.6]">
              <div>
                <span className="text-foreground-variant">{t("localAsr.foundrySelectedModel")}: </span>
                <strong>{selectedSherpaDisplayName}</strong>
                <span>
                  {" "}
                  · {selectedSherpaSizeLabel} · {selectedSherpaDownloadLabel}
                </span>
                <span> · {t(selectedSherpaModel.descKey)}</span>
              </div>
              <div>
                <span className="text-foreground-variant">{t("localAsr.sherpaModelDir")}: </span>
                <code>{sherpaModelDir || "—"}</code>
              </div>
              <div>
                <span className="text-foreground-variant">{t("localAsr.foundryLoadedModel")}: </span>
                {sherpaStatus?.loadedModelId ?? t("localAsr.foundryNotLoaded")}
              </div>
              {sherpaStatus?.error && (
                <div className="text-destructive">
                  <span>{t("localAsr.sherpaError")}: </span>
                  {sherpaStatus.error}
                </div>
              )}
            </div>

            {(sherpaBusy === "prepare" || sherpaProgress) && (
              <FoundryPrepareProgressBlock
                progress={sherpaProgress}
                modelCached={selectedSherpaCatalog?.cached === true}
                cancelRequested={sherpaCancelRequested}
              />
            )}

            {showSherpaDownloadProgress && (
              <DownloadProgressBlock
                progress={selectedSherpaDownloadProgressForDisplay}
                remoteSize={selectedSherpaRemoteSize}
                cancelRequested={sherpaDownloadCancelRequested}
              />
            )}

            <div className="flex gap-2 flex-wrap">
              <Btn
                variant="main"
                size="sm"
                disabled={sherpaBusy !== null || !sherpaAvailable}
                onClick={() => void handleEnableSherpa()}
              >
                {sherpaBusy === "enable" ? t("localAsr.foundryEnabling") : t("localAsr.sherpaSetDefault")}
              </Btn>
              <Btn
                variant="primary"
                size="sm"
                disabled={sherpaBusy !== null || !sherpaAvailable}
                onClick={() => void handlePrepareSherpa()}
              >
                {sherpaPrepareLabel}
              </Btn>
              {selectedSherpaCatalog?.cached !== true && !isSherpaDownloading && (
                <Btn
                  variant="primary"
                  size="sm"
                  disabled={sherpaBusy !== null || !sherpaAvailable}
                  onClick={() => void handleDownloadSherpa()}
                >
                  {hasSherpaPartial ? t("localAsr.resume") : t("localAsr.download")}
                </Btn>
              )}
              {isSherpaDownloading && (
                <Btn
                  variant="ghost"
                  size="sm"
                  disabled={sherpaDownloadCancelRequested}
                  onClick={() => void handleCancelSherpaDownload()}
                >
                  {sherpaDownloadCancelRequested ? t("localAsr.foundryCancelRequested") : t("localAsr.cancel")}
                </Btn>
              )}
              {sherpaBusy === "prepare" && (
                <Btn
                  variant="ghost"
                  size="sm"
                  disabled={sherpaCancelRequested}
                  onClick={() => void handleCancelSherpaPrepare()}
                >
                  {sherpaCancelRequested ? t("localAsr.foundryCancelRequested") : t("localAsr.foundryCancelPrepare")}
                </Btn>
              )}
              <Btn
                variant="ghost"
                size="sm"
                disabled={sherpaBusy !== null || !sherpaStatus?.loadedModelId}
                onClick={() => void handleReleaseSherpa()}
              >
                {sherpaBusy === "release" ? t("localAsr.foundryReleasing") : t("localAsr.releaseNow")}
              </Btn>
              <Btn
                variant="ghost"
                size="sm"
                disabled={sherpaBusy !== null}
                onClick={() => void handleRevealSherpaDir()}
              >
                {sherpaBusy === "reveal" ? t("common.loading") : t("localAsr.sherpaRevealDir")}
              </Btn>
              <Btn
                variant="ghost"
                size="sm"
                disabled={sherpaBusy !== null || !canDeleteSelectedSherpa}
                onClick={() => void handleDeleteSherpa()}
              >
                {sherpaBusy === "delete" ? t("common.loading") : t("localAsr.delete")}
              </Btn>
            </div>
          </div>
        </Card>
      )}

      {error && (
        <Card className="mb-4 !bg-destructive/20">
          <div className="text-[13px] text-destructive">{error}</div>
        </Card>
      )}
    </Wrapper>
  );
}

function FoundryPrepareProgressBlock({
  progress,
  modelCached,
  cancelRequested,
}: {
  progress: FoundryPrepareProgress | null;
  modelCached: boolean;
  cancelRequested: boolean;
}) {
  const { t } = useTranslation();
  const stages = [
    { phase: "runtime", label: t("localAsr.foundryPrepareRuntime") },
    { phase: "model", label: t("localAsr.foundryPrepareModel") },
    { phase: "load", label: t("localAsr.foundryPrepareLoad") },
  ] as const;
  const currentIndex = progress ? stages.findIndex((stage) => stage.phase === progress.phase) : -1;

  return (
    <div className="px-3 py-2.5 rounded-lg bg-foreground/[0.035] flex flex-col gap-[9px]">
      {stages.map((stage, index) => {
        const finished = progress?.phase === "finished" || currentIndex > index;
        const skippedCachedModel =
          stage.phase === "model" && modelCached && (progress?.phase === "load" || progress?.phase === "finished");
        const active = progress?.phase === stage.phase;
        const failed = progress?.phase === "failed";
        const percent =
          finished || skippedCachedModel ? 100
          : active ? Math.max(0, Math.min(100, progress?.percent ?? 0))
          : 0;
        const detail =
          skippedCachedModel ? t("localAsr.foundryPrepareModelSkipped")
          : active ? progress?.label
          : finished ? t("localAsr.foundryPrepareDone")
          : t("localAsr.foundryPrepareWaiting");
        return (
          <div key={stage.phase}>
            <div className="flex justify-between gap-3 mb-[5px]">
              <span className="text-xs text-foreground font-semibold">{stage.label}</span>
              <span className="text-[11px] text-foreground-variant">
                {failed ? t("localAsr.failed") : `${Math.round(percent)}%`}
              </span>
            </div>
            <div className="h-1.5 rounded-[3px] overflow-hidden bg-foreground/8">
              <div
                className={`h-full transition-[width] duration-[120ms] ease-linear ${failed ? "bg-destructive" : "bg-primary"}`}
                style={{ width: `${percent}%` }}
              />
            </div>
            <div className="text-[11px] text-foreground-variant mt-1">{detail}</div>
          </div>
        );
      })}
      {cancelRequested && (
        <div className="text-[11.5px] text-amber-600 leading-[1.5]">{t("localAsr.foundryCancelBestEffort")}</div>
      )}
      {progress?.phase === "failed" && progress.error && (
        <div className="text-[11.5px] text-destructive leading-[1.5]">{progress.error}</div>
      )}
    </div>
  );
}

function DownloadProgressBlock({
  progress,
  remoteSize,
  cancelRequested,
}: {
  progress?: LocalAsrDownloadProgress;
  remoteSize?: RemoteSize;
  cancelRequested: boolean;
}) {
  const { t } = useTranslation();
  const downloadedBytes = progress?.bytesDownloaded ?? 0;
  const totalBytes = progress?.bytesTotal ?? remoteSize?.totalBytes ?? 0;
  const ratio = totalBytes > 0 ? Math.min(1, downloadedBytes / totalBytes) : 0;
  const failed = progress?.phase === "failed";
  return (
    <div className="px-3 py-2.5 rounded-lg bg-foreground/[0.035] flex flex-col gap-2">
      <div className="flex justify-between gap-3">
        <span className="text-xs text-foreground font-semibold">{t("localAsr.foundryPrepareModel")}</span>
        <span className="text-[11px] text-foreground-variant">
          {failed ? t("localAsr.failed") : `${Math.round(ratio * 100)}%`}
        </span>
      </div>
      <div className="h-1.5 rounded-[3px] overflow-hidden bg-foreground/8">
        <div
          className={`h-full transition-[width] duration-[120ms] ease-linear ${failed ? "bg-destructive" : "bg-primary"}`}
          style={{ width: `${ratio * 100}%` }}
        />
      </div>
      <div className="text-[11px] text-foreground-variant">
        {failed ?
          `${t("localAsr.failed")}: ${progress?.error ?? ""}`
        : `${formatBytes(downloadedBytes)} / ${formatBytes(totalBytes)}` + (progress?.file ? ` · ${progress.file}` : "")
        }
      </div>
      {cancelRequested && (
        <div className="text-[11.5px] text-amber-600 leading-[1.5]">{t("localAsr.foundryCancelRequested")}</div>
      )}
    </div>
  );
}

function isFoundryAlias(value: string): value is FoundryLocalAsrModelAlias {
  return FOUNDRY_LOCAL_ASR_MODELS.some((model) => model.alias === value);
}

function isSherpaAlias(value: string): value is SherpaOnnxModelAlias {
  return SHERPA_ONNX_ASR_MODELS.some((model) => model.alias === value);
}

function normalizeFoundryLanguageHintForUi(value: string): FoundryLocalAsrLanguageHint {
  return value === "zh" || value === "en" ? value : "";
}

function normalizeSherpaLanguageHintForUi(value: string): SherpaOnnxLanguageHint {
  return value === "zh" || value === "en" || value === "ja" || value === "ko" || value === "yue" ? value : "";
}

function normalizeFoundryRuntimeSourceForUi(value: string): FoundryRuntimeSource {
  return value === "nuget" || value === "ort-nightly" ? value : "auto";
}

function isWindowsLikePlatform(): boolean {
  const nav = navigator as Navigator & { userAgentData?: { platform?: string } };
  const platform = nav.userAgentData?.platform || navigator.platform || navigator.userAgent;
  return /win/i.test(platform);
}

function formatFoundrySizeMb(fileSizeMb: number | null | undefined): string | null {
  if (typeof fileSizeMb !== "number" || fileSizeMb <= 0) return null;
  return Math.round(fileSizeMb).toLocaleString();
}

function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / 1024 / 1024).toFixed(0)} MB`;
  return `${(n / 1024 / 1024 / 1024).toFixed(2)} GB`;
}
