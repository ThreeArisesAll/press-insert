import { beforeEach, describe, expect, it, vi } from "vitest";
import { buildAppLibraryViewData, getContentsByLibraryId, useAppStore } from "../store/useAppStore";
import { licenseApi, type LicenseInfo } from "../api/license";
import type { Content, Library, License } from "../types";

const mockInvoke = vi.fn();

vi.mock("@tauri-apps/api/core", () => ({
  invoke: (...args: unknown[]) => mockInvoke(...args),
}));

vi.mock("../api/license", () => ({
  licenseApi: {
    validateLicense: vi.fn(),
    getLicenseInfo: vi.fn(),
    activateLicense: vi.fn(),
    getMachineCode: vi.fn(),
    checkIsPremium: vi.fn(),
  },
}));

function createLibrary(overrides?: Partial<Library>): Library {
  return {
    id: overrides?.id ?? 1,
    name: overrides?.name ?? "Library",
    library_type: overrides?.library_type ?? "custom",
    position: overrides?.position ?? 0,
    created_at: overrides?.created_at ?? Date.now(),
    updated_at: overrides?.updated_at ?? Date.now(),
  };
}

function createContent(overrides?: Partial<Content>): Content {
  return {
    id: overrides?.id ?? 1,
    library_id: overrides?.library_id ?? 1,
    content_type: overrides?.content_type ?? "text",
    text_value: overrides?.text_value ?? "Content",
    image_path: overrides?.image_path ?? null,
    position: overrides?.position ?? 0,
    is_starred: overrides?.is_starred ?? false,
    created_at: overrides?.created_at ?? Date.now(),
    updated_at: overrides?.updated_at ?? Date.now(),
  };
}

function createLicense(overrides?: Partial<License>): License {
  return {
    id: 1,
    license_key: "ABCD1234EFGH5678IJKL9012",
    machine_code: "machine-123",
    instance_id: "instance-123",
    activated_at: 1_700_000_000,
    last_validated_at: 1_700_000_000,
    validation_status: "active",
    deactivated_at: null,
    deactivation_pending_sync: false,
    deactivation_sync_attempts: 0,
    last_deactivation_sync_error: null,
    is_active: true,
    ...overrides,
  };
}

function createLicenseInfo(overrides?: Partial<LicenseInfo>): LicenseInfo {
  return {
    is_active: true,
    is_premium: true,
    license_key: "ABCD1234EFGH5678IJKL9012",
    machine_code: "machine-123",
    activated_at: 1_700_000_000,
    last_validated_at: 1_700_000_001,
    validation_status: "active",
    instance_id: "instance-123",
    deactivated_at: null,
    deactivation_pending_sync: false,
    deactivation_sync_attempts: 0,
    last_deactivation_sync_error: null,
    ...overrides,
  };
}

function createDeferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe("useAppStore core state transitions", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    useAppStore.setState({
      libraries: [],
      selectedLibraryId: null,
      contents: [],
      selectedContentId: null,
      theme: "system",
      windowBehavior: "minimize",
      autoAppendComboSpace: true,
      directInsertEnabled: true,
      contentItemTooltipEnabled: false,
      inputMode: "normal",
      inputBuffer: "",
      license: null,
      isPremium: false,
    });
  });

  it("setLibraries falls back to clipboard library", () => {
    useAppStore.setState({
      selectedLibraryId: 999,
      contents: [
        createContent({ id: 100, library_id: 10 }),
        createContent({ id: 200, library_id: 20 }),
      ],
    });

    useAppStore
      .getState()
      .setLibraries([
        createLibrary({ id: 10, name: "Clipboard", library_type: "clipboard" }),
        createLibrary({ id: 20, name: "Custom A" }),
      ]);

    const state = useAppStore.getState();
    expect(state.selectedLibraryId).toBe(10);
  });

  it("setContents replaces app content list while keeping selected library", () => {
    useAppStore.setState({
      libraries: [
        createLibrary({ id: 10, name: "Clipboard", library_type: "clipboard" }),
        createLibrary({ id: 20, name: "Custom A" }),
      ],
      selectedLibraryId: 20,
      contents: [createContent({ id: 1, library_id: 10 })],
    });

    useAppStore
      .getState()
      .setContents([
        createContent({ id: 2, library_id: 20 }),
        createContent({ id: 3, library_id: 10 }),
      ]);

    const state = useAppStore.getState();
    expect(state.selectedLibraryId).toBe(20);
    expect(state.contents.map((content) => content.id)).toEqual([2, 3]);
  });

  it("setContents clears selectedContentId when the selected item is no longer present", () => {
    useAppStore.setState({
      contents: [
        createContent({ id: 1, library_id: 10 }),
        createContent({ id: 2, library_id: 20 }),
      ],
      selectedContentId: 2,
    });

    useAppStore.getState().setContents([createContent({ id: 3, library_id: 20 })]);

    const state = useAppStore.getState();
    expect(state.contents.map((content) => content.id)).toEqual([3]);
    expect(state.selectedContentId).toBeNull();
  });

  it("deleteLibrary removes related contents and falls back to clipboard library", () => {
    useAppStore.setState({
      libraries: [
        createLibrary({ id: 10, name: "Clipboard", library_type: "clipboard" }),
        createLibrary({ id: 20, name: "Custom A" }),
      ],
      selectedLibraryId: 20,
      contents: [
        createContent({ id: 1, library_id: 20 }),
        createContent({ id: 2, library_id: 10 }),
      ],
      selectedContentId: 1,
    });

    useAppStore.getState().deleteLibrary(20);

    const state = useAppStore.getState();
    expect(state.libraries.map((library) => library.id)).toEqual([10]);
    expect(state.contents.map((content) => content.id)).toEqual([2]);
    expect(state.selectedLibraryId).toBe(10);
    expect(state.selectedContentId).toBeNull();
  });

  it("buildAppLibraryViewData derives library list, counts, and current contents in one pass", () => {
    const clipboardLibrary = createLibrary({
      id: 10,
      name: "Clipboard",
      library_type: "clipboard",
    });
    const customLibrary = createLibrary({ id: 20, name: "Custom A" });
    const contentA = createContent({ id: 1, library_id: 20 });
    const contentB = createContent({ id: 2, library_id: 20 });
    const contentC = createContent({ id: 3, library_id: 10 });

    const viewData = buildAppLibraryViewData(
      [clipboardLibrary, customLibrary],
      [contentA, contentB, contentC],
      20
    );

    expect(viewData.customLibraryCount).toBe(1);
    expect(viewData.currentContents).toEqual([contentA, contentB]);
    expect(viewData.contentCountByLibrary.get(10)).toBe(1);
    expect(viewData.contentCountByLibrary.get(20)).toBe(2);
    expect(viewData.libraryById.get(20)).toEqual(customLibrary);
    expect(viewData.libraryListData).toEqual([
      {
        id: "10",
        name: "Clipboard",
        contentCount: 1,
        isClipboardHistory: true,
      },
      {
        id: "20",
        name: "Custom A",
        contentCount: 2,
        isClipboardHistory: false,
      },
    ]);
  });

  it("getContentsByLibraryId returns only the requested library contents", () => {
    const contentA = createContent({ id: 1, library_id: 10 });
    const contentB = createContent({ id: 2, library_id: 20 });
    const contentC = createContent({ id: 3, library_id: 10 });

    expect(getContentsByLibraryId([contentA, contentB, contentC], 10)).toEqual([
      contentA,
      contentC,
    ]);
    expect(getContentsByLibraryId([contentA, contentB, contentC], null)).toEqual([]);
  });

  it("setWindowBehavior rolls back state when backend apply fails", async () => {
    const consoleErrorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    mockInvoke.mockRejectedValueOnce(new Error("apply failed"));

    await useAppStore.getState().setWindowBehavior("normal");

    expect(mockInvoke).toHaveBeenCalledWith("set_window_behavior", {
      input: { mode: "normal" },
    });
    expect(useAppStore.getState().windowBehavior).toBe("minimize");
    expect(consoleErrorSpy).toHaveBeenCalled();
    consoleErrorSpy.mockRestore();
  });

  it("setWindowBehavior keeps latest successful mode when earlier request fails later", async () => {
    const firstRequest = createDeferred<void>();
    const secondRequest = createDeferred<void>();

    mockInvoke
      .mockImplementationOnce(() => firstRequest.promise)
      .mockImplementationOnce(() => secondRequest.promise);

    const firstCall = useAppStore.getState().setWindowBehavior("normal");
    const secondCall = useAppStore.getState().setWindowBehavior("always-on-top");

    await Promise.resolve();
    expect(useAppStore.getState().windowBehavior).toBe("always-on-top");

    secondRequest.resolve();
    await secondCall;

    firstRequest.reject(new Error("apply failed"));
    await firstCall;

    expect(useAppStore.getState().windowBehavior).toBe("always-on-top");
  });

  it("setAutoAppendComboSpace updates the toggle state", () => {
    useAppStore.getState().setAutoAppendComboSpace(false);
    expect(useAppStore.getState().autoAppendComboSpace).toBe(false);

    useAppStore.getState().setAutoAppendComboSpace(true);
    expect(useAppStore.getState().autoAppendComboSpace).toBe(true);
  });

  it("setContentItemTooltipEnabled updates the toggle state", () => {
    useAppStore.getState().setContentItemTooltipEnabled(false);
    expect(useAppStore.getState().contentItemTooltipEnabled).toBe(false);

    useAppStore.getState().setContentItemTooltipEnabled(true);
    expect(useAppStore.getState().contentItemTooltipEnabled).toBe(true);
  });

  it("activateLicense resolves even when post-refresh fails", async () => {
    const consoleErrorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.mocked(licenseApi.activateLicense).mockResolvedValue({
      success: true,
      message: "activated",
      requires_migration: false,
      license_info: null,
    });
    vi.mocked(licenseApi.validateLicense).mockResolvedValue({
      valid: true,
      error: null,
      license_key: null,
      activation_limit: null,
      usage_count: null,
      instance_count: null,
      instance_id: null,
    });
    vi.mocked(licenseApi.getLicenseInfo).mockRejectedValue(new Error("db unavailable"));
    useAppStore.setState({
      license: createLicense(),
      isPremium: true,
    });

    const result = await useAppStore.getState().activateLicense("ABCD1234EFGH5678IJKL9012");

    expect(result.success).toBe(true);
    expect(result.message).toBe("activated");
    expect(consoleErrorSpy).toHaveBeenCalled();
    consoleErrorSpy.mockRestore();
  });
});
