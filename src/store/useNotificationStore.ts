import { create } from "zustand";

/** Default auto-dismiss timeout for notifications (ms) */
const DEFAULT_AUTO_DISMISS_MS = 4000;

export type NotificationType = "info" | "error";

export interface NotificationItem {
  id: string;
  type: NotificationType;
  message: string;
}

export interface EnqueueNotificationInput {
  message: string;
  type?: NotificationType;
}

interface NotificationStore {
  notifications: NotificationItem[];
  enqueue: (input: EnqueueNotificationInput) => string;
  dismiss: (id: string) => void;
  clear: () => void;
}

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

  enqueue({ message, type = "info" }: EnqueueNotificationInput): string {
    const id = crypto.randomUUID();
    set((state) => ({ notifications: [...state.notifications, { id, type, message }] }));
    autoDismissTimers.set(
      id,
      setTimeout(() => get().dismiss(id), DEFAULT_AUTO_DISMISS_MS),
    );
    return id;
  },

  dismiss(id: string): void {
    clearNotificationTimer(id);
    set((state) => ({ notifications: state.notifications.filter((notification) => notification.id !== id) }));
  },

  clear(): void {
    for (const id of Array.from(autoDismissTimers.keys())) {
      clearNotificationTimer(id);
    }
    set({ notifications: [] });
  },
}));
