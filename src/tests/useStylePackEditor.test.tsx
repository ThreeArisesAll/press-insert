import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useStylePackEditor } from "../hooks/useStylePackEditor";
import type { StylePack } from "../lib/types";

const { list, save, listen, unlisten } = vi.hoisted(() => ({
  list: vi.fn(),
  save: vi.fn(),
  listen: vi.fn(),
  unlisten: vi.fn(),
}));
vi.mock("../api", () => ({ isTauri: true, listStylePacks: list, saveStylePack: save }));
vi.mock("@tauri-apps/api/event", () => ({ listen }));

function pack(id: string, active = false): StylePack {
  return {
    id,
    name: id,
    description: "fixture",
    author: null,
    version: "1.0.0",
    kind: "custom",
    baseMode: "light",
    prompt: "accepted prompt",
    examples: [],
    tags: [],
    iconPath: null,
    enabled: true,
    active,
    createdAt: "1",
    updatedAt: "1",
    recommendedModel: null,
    compatibleAppVersion: null,
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => (resolve = done));
  return { promise, resolve };
}

let first: StylePack;
let second: StylePack;
let onInvalidation: () => void;

describe("style pack editor accepted state and drafts", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    first = pack("custom.first", true);
    second = pack("custom.second");
    list.mockResolvedValue([first, second]);
    listen.mockImplementation(async (_event, handler) => {
      onInvalidation = handler;
      return unlisten;
    });
  });

  async function loadedEditor() {
    const hook = renderHook(() => useStylePackEditor());
    await waitFor(() => expect(hook.result.current.isLoading).toBe(false));
    return hook;
  }

  it("hydrates accepted state without saving and selects the active pack", async () => {
    const { result } = await loadedEditor();
    expect(result.current.selectedId).toBe(first.id);
    expect(result.current.draft).toEqual(first);
    expect(result.current.dirty).toBe(false);
    expect(save).not.toHaveBeenCalled();
  });

  it("keeps unsaved fields through preferences invalidation while refreshing active and enabled state", async () => {
    const { result } = await loadedEditor();
    act(() => result.current.patchDraft({ name: "edited", prompt: "unsaved prompt" }));
    const updated = { ...first, active: false, enabled: false, updatedAt: "2", prompt: "server prompt" };
    list.mockResolvedValue([updated, { ...second, active: true }]);
    act(() => onInvalidation());
    await waitFor(() => expect(result.current.selectedPack?.updatedAt).toBe("2"));

    expect(result.current.selectedId).toBe(first.id);
    expect(result.current.draft).toMatchObject({
      name: "edited",
      prompt: "unsaved prompt",
      active: false,
      enabled: false,
    });
    expect(result.current.dirty).toBe(true);
    act(() => result.current.discardDraftChanges());
    expect(result.current.draft).toEqual(updated);
    expect(result.current.dirty).toBe(false);
  });

  it("accepts only the latest query and preserves a selection made while it loads", async () => {
    const { result } = await loadedEditor();
    const old = deferred<StylePack[]>();
    const latest = deferred<StylePack[]>();
    list.mockReturnValueOnce(old.promise).mockReturnValueOnce(latest.promise);
    let oldPending!: Promise<void>;
    let latestPending!: Promise<void>;
    act(() => {
      oldPending = result.current.loadPacks(first.id);
      latestPending = result.current.loadPacks(first.id);
      result.current.selectPack(second.id);
    });
    const fresh = { ...second, name: "fresh second" };
    await act(async () => {
      latest.resolve([first, fresh]);
      await latestPending;
    });
    await act(async () => {
      old.resolve([first, second]);
      await oldPending;
    });
    expect(result.current.selectedPack).toEqual(fresh);
    expect(result.current.selectedId).toBe(second.id);
    expect(result.current.isLoading).toBe(false);
  });

  it("retains a failed draft through reconciliation and allows the same draft to be retried", async () => {
    const { result } = await loadedEditor();
    act(() => result.current.patchDraft({ prompt: "unsaved prompt" }));
    save.mockRejectedValueOnce({ kind: "Io", message: "preferences write failed" });
    await act(async () => {
      expect(await result.current.savePack()).toBeNull();
    });
    expect(result.current.error).toEqual({ action: "save", message: "preferences write failed" });
    list.mockResolvedValue([{ ...first, updatedAt: "2" }, second]);
    act(() => onInvalidation());
    await waitFor(() => expect(result.current.selectedPack?.updatedAt).toBe("2"));
    expect(result.current.draft?.prompt).toBe("unsaved prompt");
    expect(result.current.dirty).toBe(true);
    expect(result.current.error?.action).toBe("save");

    const saved = { ...first, prompt: "unsaved prompt", updatedAt: "3" };
    save.mockResolvedValueOnce(saved);
    list.mockResolvedValue([saved, second]);
    await act(async () => {
      expect(await result.current.savePack()).toEqual(saved);
    });
    expect(result.current.dirty).toBe(false);
    expect(result.current.error).toBeNull();
    expect(result.current.draft).toEqual(saved);
  });

  it("does not clear an edit made while an earlier draft is saving", async () => {
    const { result } = await loadedEditor();
    act(() => result.current.patchDraft({ prompt: "first draft" }));
    const ack = deferred<StylePack>();
    save.mockReturnValueOnce(ack.promise);
    let pending!: Promise<StylePack | null>;
    act(() => {
      pending = result.current.savePack();
    });
    expect(result.current.isSaving).toBe(true);
    act(() => result.current.patchDraft({ prompt: "newer draft" }));
    const saved = { ...first, prompt: "first draft", updatedAt: "2" };
    list.mockResolvedValue([saved, second]);
    await act(async () => {
      ack.resolve(saved);
      await pending;
    });

    expect(result.current.selectedPack).toEqual(saved);
    expect(result.current.draft?.prompt).toBe("newer draft");
    expect(result.current.dirty).toBe(true);
    expect(result.current.isSaving).toBe(false);
    expect(save).toHaveBeenCalledTimes(1);
  });

  it("discards against the accepted receipt only after an in-flight save finishes", async () => {
    const { result } = await loadedEditor();
    act(() => result.current.patchDraft({ prompt: "first draft" }));
    const ack = deferred<StylePack>();
    save.mockReturnValueOnce(ack.promise);
    let pending!: Promise<StylePack | null>;
    act(() => {
      pending = result.current.savePack();
    });
    act(() => {
      result.current.patchDraft({ prompt: "newer draft" });
      result.current.discardDraftChanges();
    });
    expect(result.current.draft?.prompt).toBe("newer draft");
    const saved = { ...first, prompt: "first draft", updatedAt: "2" };
    list.mockResolvedValue([saved, second]);
    await act(async () => {
      ack.resolve(saved);
      await pending;
    });
    expect(result.current.draft?.prompt).toBe("newer draft");
    expect(result.current.dirty).toBe(true);
    act(() => result.current.discardDraftChanges());
    expect(result.current.draft).toEqual(saved);
    expect(result.current.dirty).toBe(false);
  });

  it("rejects an old query after accepting the save receipt", async () => {
    const { result } = await loadedEditor();
    const old = deferred<StylePack[]>();
    list.mockReturnValueOnce(old.promise);
    let oldPending!: Promise<void>;
    act(() => {
      oldPending = result.current.loadPacks();
      result.current.patchDraft({ prompt: "saved prompt" });
    });
    const saved = { ...first, prompt: "saved prompt", updatedAt: "2" };
    save.mockResolvedValueOnce(saved);
    list.mockResolvedValue([saved, second]);
    await act(async () => {
      await result.current.savePack();
    });
    await act(async () => {
      old.resolve([first, second]);
      await oldPending;
    });
    expect(result.current.selectedPack).toEqual(saved);
    expect(result.current.draft).toEqual(saved);
    expect(result.current.dirty).toBe(false);
  });

  it("preserves accepted data on load failure and retries", async () => {
    const { result } = await loadedEditor();
    act(() => result.current.patchDraft({ name: "draft name" }));
    list.mockRejectedValueOnce(new Error("load unavailable"));
    await act(async () => {
      await result.current.loadPacks();
    });
    expect(result.current.packs).toEqual([first, second]);
    expect(result.current.draft?.name).toBe("draft name");
    expect(result.current.error).toEqual({ action: "load", message: "load unavailable" });
    await act(async () => {
      await result.current.loadPacks();
    });
    expect(result.current.draft?.name).toBe("draft name");
    expect(result.current.error).toBeNull();
  });

  it("does not discard a draft when selecting its current pack again", async () => {
    const { result } = await loadedEditor();
    act(() => {
      result.current.patchDraft({ prompt: "draft" });
      result.current.selectPack(first.id);
    });
    expect(result.current.draft?.prompt).toBe("draft");
    expect(result.current.dirty).toBe(true);
  });

  it("defers invalidation reads until the save receipt and then accepts the newer native state", async () => {
    const { result } = await loadedEditor();
    act(() => result.current.patchDraft({ prompt: "saved prompt" }));
    const ack = deferred<StylePack>();
    save.mockReturnValueOnce(ack.promise);
    let pending!: Promise<StylePack | null>;
    act(() => {
      pending = result.current.savePack();
    });
    const newer = { ...first, prompt: "saved prompt", enabled: false, active: false, updatedAt: "3" };
    list.mockResolvedValueOnce([newer, { ...second, active: true }]);
    act(() => onInvalidation());
    expect(list).toHaveBeenCalledTimes(1);
    await act(async () => {
      ack.resolve({ ...first, prompt: "saved prompt", updatedAt: "2" });
      await pending;
    });

    expect(result.current.selectedPack).toEqual(newer);
    expect(result.current.draft).toEqual(newer);
    expect(result.current.dirty).toBe(false);
  });

  it("keeps acknowledged active state if confirmation loading fails", async () => {
    const { result } = await loadedEditor();
    act(() => result.current.patchDraft({ prompt: "saved prompt" }));
    const saved = { ...first, prompt: "saved prompt", active: true, updatedAt: "2" };
    save.mockResolvedValueOnce(saved);
    list.mockRejectedValueOnce(new Error("confirmation unavailable"));
    await act(async () => {
      await result.current.savePack();
    });
    expect(result.current.selectedPack).toEqual(saved);
    expect(result.current.draft).toEqual(saved);
    expect(result.current.dirty).toBe(false);
    expect(result.current.error).toEqual({ action: "load", message: "confirmation unavailable" });
  });

  it("reconciles invalidation received while the post-save confirmation is pending", async () => {
    const { result } = await loadedEditor();
    act(() => result.current.patchDraft({ prompt: "saved prompt" }));
    const saved = { ...first, prompt: "saved prompt", updatedAt: "2" };
    const newer = { ...saved, enabled: false, active: false, updatedAt: "3" };
    save.mockResolvedValueOnce(saved);
    const confirmation = deferred<StylePack[]>();
    list.mockReturnValueOnce(confirmation.promise).mockResolvedValueOnce([newer, { ...second, active: true }]);
    let pending!: Promise<StylePack | null>;
    act(() => {
      pending = result.current.savePack();
    });
    await waitFor(() => expect(list).toHaveBeenCalledTimes(2));
    act(() => onInvalidation());
    await act(async () => {
      confirmation.resolve([saved, second]);
      await pending;
    });
    await waitFor(() => expect(result.current.selectedPack?.updatedAt).toBe("3"));
    expect(result.current.selectedPack?.enabled).toBe(false);
    expect(result.current.draft?.enabled).toBe(false);
    expect(result.current.dirty).toBe(false);
  });

  it("cleans up listener registration that finishes after unmount", async () => {
    const registration = deferred<() => void>();
    listen.mockReturnValueOnce(registration.promise);
    const { unmount } = renderHook(() => useStylePackEditor());
    unmount();
    await act(async () => registration.resolve(unlisten));
    expect(unlisten).toHaveBeenCalledTimes(1);
    expect(list).not.toHaveBeenCalled();
  });
});
