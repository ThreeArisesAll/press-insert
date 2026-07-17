import { create } from "zustand";

/** Default auto-dismiss timeout for notifications (ms) */
export const DEFAULT_AUTO_DISMISS_MS = 5000;
/** Auto-dismiss timeout after hover-leave (ms) */
const RESUME_DISMISS_MS = 1000;
/** Maximum simultaneous visible notifications */
const MAX_VISIBLE = 8;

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
  pauseAutoDismiss: (id: string) => void;
  resumeAutoDismiss: (id: string) => void;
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
    set((state) => {
      const next = [...state.notifications, { id, type, message }];
      // ponytail: drop oldest in-place when over capacity
      while (next.length > MAX_VISIBLE) {
        const removed = next.shift()!;
        clearNotificationTimer(removed.id);
      }
      return { notifications: next };
    });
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

  pauseAutoDismiss(id: string): void {
    clearNotificationTimer(id);
  },

  resumeAutoDismiss(id: string): void {
    autoDismissTimers.set(
      id,
      setTimeout(() => get().dismiss(id), RESUME_DISMISS_MS),
    );
  },
}));
