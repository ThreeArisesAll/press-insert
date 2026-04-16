import { create } from "zustand";

/** Default auto-dismiss timeout for notifications (ms) */
const DEFAULT_AUTO_DISMISS_MS = 4000;

export type NotificationType = "info" | "error";

export interface NotificationItem {
  id: string;
  type: NotificationType;
  message: string;
  createdAt: number;
}

export interface EnqueueNotificationInput {
  message: string;
  type?: NotificationType;
  autoDismissMs?: number | null;
}

interface NotificationStore {
  notifications: NotificationItem[];
  enqueue: (input: EnqueueNotificationInput) => string;
  dismiss: (id: string) => void;
  clear: () => void;
}

let notificationCounter = 0;
const autoDismissTimers = new Map<string, ReturnType<typeof setTimeout>>();

function clearNotificationTimer(id: string): void {
  const timer = autoDismissTimers.get(id);
  if (!timer) {
    return;
  }
  clearTimeout(timer);
  autoDismissTimers.delete(id);
}

export const useNotificationStore = create<NotificationStore>((set, get) => ({
  notifications: [],

  enqueue({
    message,
    type = "info",
    autoDismissMs = DEFAULT_AUTO_DISMISS_MS,
  }: EnqueueNotificationInput): string {
    const id = `${Date.now()}-${notificationCounter++}`;
    const notification: NotificationItem = {
      id,
      type,
      message,
      createdAt: Date.now(),
    };

    set((state) => ({
      notifications: [...state.notifications, notification],
    }));

    if (autoDismissMs !== null && autoDismissMs > 0) {
      const timer = setTimeout(() => {
        get().dismiss(id);
      }, autoDismissMs);
      autoDismissTimers.set(id, timer);
    }

    return id;
  },

  dismiss(id: string): void {
    clearNotificationTimer(id);
    set((state) => ({
      notifications: state.notifications.filter((notification) => notification.id !== id),
    }));
  },

  clear(): void {
    for (const id of Array.from(autoDismissTimers.keys())) {
      clearNotificationTimer(id);
    }
    set({ notifications: [] });
  },
}));
