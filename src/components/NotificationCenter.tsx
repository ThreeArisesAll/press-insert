import { useI18n } from "../i18n";
import { useNotificationStore } from "../store/useNotificationStore";
import { X } from "./icons";

const notificationTypeStyles = {
  info: "bg-surface/90 border border-border/20 text-foreground",
  error: "bg-destructive/90 border border-destructive text-background",
} as const;

export function NotificationCenter() {
  const { t } = useI18n();
  const notifications = useNotificationStore((state) => state.notifications);
  const dismiss = useNotificationStore((state) => state.dismiss);

  if (notifications.length === 0) {
    return null;
  }

  return (
    <div className="fixed bottom-4 left-0 z-40 w-full max-w-[90vw] px-4 pointer-events-none">
      <div className="flex flex-col items-start gap-2">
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
                className="rounded-full mt-0.5 p-0.5 bg-black/20 hover:bg-black/50 dark:bg-white/20 dark:hover:bg-white/50 transition-colors duration-200 flex-shrink-0"
                aria-label={t("notification.dismiss")}
              >
                <X className="h-3 w-3" />
              </button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
