import { act } from "./testUtils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useNotificationStore, DEFAULT_AUTO_DISMISS_MS } from "../store/useNotificationStore";

describe("useNotificationStore", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    act(() => {
      useNotificationStore.getState().clear();
    });
  });

  afterEach(() => {
    act(() => {
      useNotificationStore.getState().clear();
    });
    vi.runOnlyPendingTimers();
    vi.useRealTimers();
  });

  it("enqueues notifications and supports manual dismiss", () => {
    const { enqueue, dismiss } = useNotificationStore.getState();

    let notificationId = "";
    act(() => {
      notificationId = enqueue({
        message: "Manual paste required. Press your configured paste shortcut to paste.",
        type: "info",
      });
    });

    const queued = useNotificationStore.getState().notifications;
    expect(queued).toHaveLength(1);
    expect(queued[0]).toMatchObject({
      id: notificationId,
      type: "info",
      message: "Manual paste required. Press your configured paste shortcut to paste.",
    });

    act(() => {
      dismiss(notificationId);
    });

    expect(useNotificationStore.getState().notifications).toHaveLength(0);
  });

  it("auto dismisses notifications after timeout", () => {
    const { enqueue } = useNotificationStore.getState();

    act(() => {
      enqueue({ message: "Failed to rename library: permission denied", type: "error" });
    });

    expect(useNotificationStore.getState().notifications).toHaveLength(1);

    act(() => {
      vi.advanceTimersByTime(DEFAULT_AUTO_DISMISS_MS - 1);
    });
    expect(useNotificationStore.getState().notifications).toHaveLength(1);

    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(useNotificationStore.getState().notifications).toHaveLength(0);
  });
});
