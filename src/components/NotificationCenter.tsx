import { useI18n } from "../i18n";
import { useNotificationStore } from "../store/useNotificationStore";
import { X } from "./icons";

const notificationTypeStyles = {
  info: "bg-surface/90 border border-border/20 text-foreground",
  error: "bg-destructive/90 border border-destructive text-foreground",
} as const;

export function NotificationCenter() {
  const { t } = useI18n();
  const notifications = useNotificationStore((state) => state.notifications);
  const dismiss = useNotificationStore((state) => state.dismiss);

  if (notifications.length === 0) {
    return null;
  }

  return (
    <div className="fixed top-4 left-1/2 z-40 w-full max-w-[90vw] -translate-x-1/2 px-4 pointer-events-none">
      <div className="flex flex-col items-center gap-2">
        {notifications.map((notification) => (
          <div
            key={notification.id}
            className={`w-fit max-w-full rounded-lg px-3 py-2 pointer-events-auto ${notificationTypeStyles[notification.type]}`}
            role={notification.type === "error" ? "alert" : "status"}
            aria-live={notification.type === "error" ? "assertive" : "polite"}
          >
            <div className="flex items-start gap-2">
              <p className="text-sm break-words flex-1">{notification.message}</p>
              <button
                type="button"
                onClick={() => dismiss(notification.id)}
                className="rounded-full p-0.5 bg-black/10 hover:bg-black/50 dark:bg-white/10 dark:hover:bg-white/50 transition-colors duration-200 flex-shrink-0"
                aria-label={t("notification.dismiss")}
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
