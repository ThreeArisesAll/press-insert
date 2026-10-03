import { useCallback, useEffect, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { isTauri, listStylePacks, saveStylePack } from "../api";
import { EVENT_PREFS_CHANGED } from "../constants/tauriEvents";
import type { StylePack } from "../lib/types";
import { errorMessage } from "../utils/errors";

function clonePack(pack: StylePack): StylePack {
  return { ...pack, tags: [...pack.tags], examples: pack.examples.map((example) => ({ ...example })) };
}

function fingerprint(pack: StylePack | null): string {
  if (!pack) return "";
  return JSON.stringify({
    name: pack.name,
    description: pack.description,
    author: pack.author ?? "",
    version: pack.version,
    prompt: pack.prompt,
    examples: pack.examples,
    tags: pack.tags,
    recommendedModel: pack.recommendedModel ?? "",
    compatibleAppVersion: pack.compatibleAppVersion ?? "",
  });
}

interface EditorState {
  packs: StylePack[];
  selectedId: string | null;
  draft: StylePack | null;
}

export function useStylePackEditor() {
  const [state, setState] = useState<EditorState>({ packs: [], selectedId: null, draft: null });
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<{ action: "load" | "save"; message: string } | null>(null);
  const mountedRef = useRef(false);
  const queryIdRef = useRef(0);
  const savingRef = useRef(false);
  const deferredRefreshRef = useRef(false);
  const selectedIdRef = useRef(state.selectedId);
  selectedIdRef.current = state.selectedId;

  const refresh = useCallback(async (preferredId?: string | null, clearError = true, afterSave = false) => {
    if (savingRef.current && !afterSave) {
      deferredRefreshRef.current = true;
      return;
    }
    const requestId = ++queryIdRef.current;
    const selectionAtStart = selectedIdRef.current;
    setIsLoading(true);
    if (clearError) setError(null);
    try {
      const packs = await listStylePacks();
      if (!mountedRef.current || requestId !== queryIdRef.current) return;
      setState((previous) => {
        const preferred = previous.selectedId === selectionAtStart ? preferredId : previous.selectedId;
        const selectedId =
          [preferred, previous.selectedId, packs.find((pack) => pack.active)?.id, packs[0]?.id].find(
            (id) => id && packs.some((pack) => pack.id === id),
          ) ?? null;
        const selected = packs.find((pack) => pack.id === selectedId) ?? null;
        const oldSelected = previous.packs.find((pack) => pack.id === previous.selectedId) ?? null;
        const keepDraft =
          selectedId === previous.selectedId && fingerprint(previous.draft) !== fingerprint(oldSelected);
        return {
          packs,
          selectedId,
          draft:
            keepDraft && previous.draft && selected ?
              { ...previous.draft, enabled: selected.enabled, active: selected.active }
            : selected ? clonePack(selected)
            : null,
        };
      });
    } catch (error) {
      if (mountedRef.current && requestId === queryIdRef.current)
        setError((previous) =>
          previous?.action === "save" ? previous : { action: "load", message: errorMessage(error) },
        );
    } finally {
      if (mountedRef.current && requestId === queryIdRef.current) setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    let disposed = false;
    let unlisten: (() => void) | undefined;
    void (async () => {
      try {
        if (isTauri) {
          unlisten = await listen(EVENT_PREFS_CHANGED, () => void refresh(undefined, false));
          if (disposed) {
            unlisten();
            return;
          }
        }
      } catch {}
      if (!disposed) await refresh(undefined, false);
    })();
    return () => {
      disposed = true;
      mountedRef.current = false;
      ++queryIdRef.current;
      unlisten?.();
    };
  }, [refresh]);

  const selectPack = useCallback((id: string) => {
    setState((previous) => {
      if (previous.selectedId === id) return previous;
      const pack = previous.packs.find((pack) => pack.id === id);
      return pack ? { ...previous, selectedId: id, draft: clonePack(pack) } : previous;
    });
  }, []);
  const patchDraft = useCallback((patch: Partial<StylePack>) => {
    setState((previous) => ({ ...previous, draft: previous.draft ? { ...previous.draft, ...patch } : null }));
  }, []);
  const discardDraftChanges = useCallback(() => {
    if (savingRef.current) return;
    setState((previous) => {
      const selected = previous.packs.find((pack) => pack.id === previous.selectedId);
      return { ...previous, draft: selected ? clonePack(selected) : null };
    });
    setError(null);
  }, []);

  const savePack = async (pack = state.draft): Promise<StylePack | null> => {
    if (!pack || savingRef.current) return null;
    const sent = { ...pack, tags: pack.tags.filter(Boolean) };
    savingRef.current = true;
    ++queryIdRef.current;
    setIsLoading(false);
    setIsSaving(true);
    setError(null);
    try {
      const saved = await saveStylePack(sent);
      if (!mountedRef.current) return saved;
      ++queryIdRef.current;
      setState((previous) => ({
        ...previous,
        packs:
          previous.packs.some((pack) => pack.id === saved.id) ?
            previous.packs.map((pack) => (pack.id === saved.id ? saved : pack))
          : [...previous.packs, saved],
        draft:
          previous.selectedId === saved.id && fingerprint(previous.draft) === fingerprint(pack) ?
            clonePack(saved)
          : previous.draft,
      }));
      return saved;
    } catch (error) {
      if (mountedRef.current) setError({ action: "save", message: errorMessage(error) });
      return null;
    } finally {
      deferredRefreshRef.current = false;
      if (mountedRef.current) await refresh(undefined, false, true);
      savingRef.current = false;
      if (mountedRef.current) {
        setIsSaving(false);
        if (deferredRefreshRef.current) {
          deferredRefreshRef.current = false;
          void refresh(undefined, false);
        }
      }
    }
  };

  const selectedPack = state.packs.find((pack) => pack.id === state.selectedId) ?? null;
  const loadPacks = useCallback((preferredId?: string | null) => refresh(preferredId), [refresh]);
  return {
    ...state,
    selectedPack,
    dirty: fingerprint(state.draft) !== fingerprint(selectedPack),
    isLoading,
    isSaving,
    error,
    loadPacks,
    selectPack,
    patchDraft,
    discardDraftChanges,
    savePack,
  };
}
