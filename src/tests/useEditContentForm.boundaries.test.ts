import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useContentForm } from "../components/modals/shared/useContentForm";
import { useEditContentForm } from "../components/modals/shared/useEditContentForm";
import { createContent } from "./helpers/contentFactory";

const mocks = vi.hoisted(() => ({ edit: vi.fn(), capture: vi.fn(), upload: vi.fn(), open: vi.fn(), notify: vi.fn() }));
vi.mock("../api", () => ({
  editContent: mocks.edit,
  captureAndSaveUrlThumbnail: mocks.capture,
  savePageThumbnailFromPath: mocks.upload,
  checkFileExists: vi.fn().mockResolvedValue(true),
  probeVideoCodec: vi.fn(),
  saveContentFilePath: vi.fn(),
}));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: mocks.open }));
vi.mock("../store", () => ({ useNotificationStore: { getState: () => ({ enqueue: mocks.notify }) } }));
vi.mock("../i18n", () => ({ useI18n: () => ({ t: (key: string) => key }) }));
vi.mock("../utils/sound", () => ({ playSound: vi.fn() }));

function setup(content = createContent()) {
  const updateStore = vi.fn(),
    close = vi.fn(),
    success = vi.fn();
  const hook = renderHook(() => {
    const form = useContentForm({ mode: "edit", contentType: content.content_type });
    const edit = useEditContentForm({
      contentForm: form,
      editingContent: content,
      editingContentId: content.id,
      closeEditContentModal: close,
      updateContent: updateStore,
      markSuccess: success,
    });
    return { form, edit };
  });
  return { ...hook, updateStore, close, success };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { resolve, promise };
}

const urlContent = () =>
  createContent({ content_type: "url", url_value: "https://example.com", thumbnail_path: "/old.jpg" });
beforeEach(() => vi.resetAllMocks());

describe("content edit transaction", () => {
  it("submits the entire draft once and keeps the store unchanged on duplicate alias", async () => {
    const content = createContent({ text_value: "OLD", tags: ["old"], rapid_alias: "original" });
    mocks.edit.mockRejectedValue(new Error("Alias already in use"));
    const hook = setup(content);
    act(() => {
      hook.result.current.form.setTextContent("NEW");
      hook.result.current.form.setTagsInput("new");
      hook.result.current.form.setRapidAlias("taken");
    });
    await act(async () => {
      await hook.result.current.edit.handleSave();
    });
    expect(mocks.edit).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ id: content.id, text_value: "NEW", tags: ["new"], rapid_alias: "taken" }),
    );
    expect(hook.updateStore).not.toHaveBeenCalled();
    expect(hook.close).not.toHaveBeenCalled();
    expect(hook.success).not.toHaveBeenCalled();
    expect(mocks.notify).toHaveBeenCalledWith({ message: "Alias already in use", type: "error" });
    hook.unmount();
  });

  it("updates the store with the complete committed content before closing", async () => {
    const content = createContent({ text_value: "old" });
    const updated = { ...content, text_value: "new", tags: ["tag"], rapid_alias: "alias", updated_at: 123 };
    mocks.edit.mockResolvedValue({ content: updated, truncated_tags: [] });
    const hook = setup(content);
    act(() => {
      hook.result.current.form.setTextContent("new");
    });
    await act(async () => {
      await hook.result.current.edit.handleSave();
    });
    expect(hook.updateStore).toHaveBeenCalledExactlyOnceWith(content.id, updated);
    expect(hook.updateStore.mock.invocationCallOrder[0]).toBeLessThan(hook.close.mock.invocationCallOrder[0]);
    expect(hook.success).toHaveBeenCalledOnce();
    hook.unmount();
  });
});

describe("thumbnail draft lifecycle", () => {
  it.each(["fetch", "upload"])("keeps %s thumbnail local until save, and cancel does not commit", async (mode) => {
    const hook = setup(urlContent());
    mocks.capture.mockResolvedValue("/new.jpg");
    mocks.open.mockResolvedValue("/source.jpg");
    mocks.upload.mockResolvedValue("/new.jpg");
    await act(async () => {
      await (mode === "fetch" ?
        hook.result.current.edit.handleFetchThumbnail()
      : hook.result.current.edit.handleThumbnailSelect());
    });
    expect(hook.result.current.edit.thumbnailPath).toBe("/new.jpg");
    expect(mocks.edit).not.toHaveBeenCalled();
    expect(hook.updateStore).not.toHaveBeenCalled();
    act(() => {
      hook.result.current.edit.handleClose();
    });
    hook.unmount();
    expect(mocks.edit).not.toHaveBeenCalled();
  });

  it("commits the draft thumbnail with the rest of the edit", async () => {
    const content = urlContent();
    const updated = { ...content, thumbnail_path: "/new.jpg" };
    mocks.capture.mockResolvedValue("/new.jpg");
    mocks.edit.mockResolvedValue({ content: updated, truncated_tags: [] });
    const hook = setup(content);
    await act(async () => {
      await hook.result.current.edit.handleFetchThumbnail();
    });
    await act(async () => {
      await hook.result.current.edit.handleSave();
    });
    expect(mocks.edit).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ thumbnail_path: "/new.jpg" }));
    expect(hook.updateStore).toHaveBeenCalledExactlyOnceWith(content.id, updated);
    hook.unmount();
  });

  it.each(["fetch", "upload"])("invalidates pending %s on close and real unmount", async (mode) => {
    const pending = deferred<string>();
    mocks.capture.mockReturnValue(pending.promise);
    mocks.open.mockResolvedValue("/source.jpg");
    mocks.upload.mockReturnValue(pending.promise);
    const hook = setup(urlContent());
    let operation!: Promise<void>;
    await act(async () => {
      operation =
        mode === "fetch" ?
          hook.result.current.edit.handleFetchThumbnail()
        : hook.result.current.edit.handleThumbnailSelect();
    });
    act(() => {
      hook.result.current.edit.handleClose();
    });
    hook.unmount();
    await act(async () => {
      pending.resolve("/late.jpg");
      await operation;
    });
    expect(mocks.edit).not.toHaveBeenCalled();
    expect(hook.updateStore).not.toHaveBeenCalled();
    expect(mocks.notify).not.toHaveBeenCalled();
  });

  it("does not start an upload if the file picker completes after unmount", async () => {
    const selected = deferred<string>();
    mocks.open.mockReturnValue(selected.promise);
    const hook = setup(urlContent());
    let operation!: Promise<void>;
    await act(async () => {
      operation = hook.result.current.edit.handleThumbnailSelect();
    });
    hook.unmount();
    await act(async () => {
      selected.resolve("/late.jpg");
      await operation;
    });
    expect(mocks.upload).not.toHaveBeenCalled();
    expect(mocks.edit).not.toHaveBeenCalled();
  });

  it("a newer upload wins over an older fetch", async () => {
    const pending = deferred<string>();
    mocks.capture.mockReturnValue(pending.promise);
    mocks.open.mockResolvedValue("/source.jpg");
    mocks.upload.mockResolvedValue("/upload.jpg");
    const hook = setup(urlContent());
    let fetching!: Promise<void>;
    act(() => {
      fetching = hook.result.current.edit.handleFetchThumbnail();
    });
    await act(async () => {
      await hook.result.current.edit.handleThumbnailSelect();
    });
    await act(async () => {
      pending.resolve("/stale.jpg");
      await fetching;
    });
    expect(hook.result.current.edit.thumbnailPath).toBe("/upload.jpg");
    expect(mocks.edit).not.toHaveBeenCalled();
    hook.unmount();
  });
});
