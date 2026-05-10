import { useI18n } from "../i18n";
import { useNotificationStore } from "../store/useNotificationStore";
import { X } from "./icons";

const notificationTypeStyles = {
  info: "bg-surface border-border text-foreground",
  error: "bg-destructive/10 border-destructive text-destructive",
} as const;

export function NotificationCenter() {
  const { t } = useI18n();
  const notifications = useNotificationStore((state) => state.notifications);
  const dismiss = useNotificationStore((state) => state.dismiss);

  if (notifications.length === 0) {
    return null;
  }

  return (
    <div className="fixed top-4 left-1/2 z-40 w-full max-w-[85vw] -translate-x-1/2 px-4 pointer-events-none">
      <div className="flex flex-col items-center gap-2">
        {notifications.map((notification) => (
          <div
            key={notification.id}
            className={`w-fit max-w-full rounded-lg border px-4 py-2 pointer-events-auto ${
              notificationTypeStyles[notification.type]
            }`}
            role={notification.type === "error" ? "alert" : "status"}
            aria-live={notification.type === "error" ? "assertive" : "polite"}
          >
            <div className="flex items-start gap-3">
              <p className="text-sm break-words">{notification.message}</p>
              <button
                type="button"
                onClick={() => dismiss(notification.id)}
                className="mt-0.5 rounded p-0.5 hover:bg-background/20"
                aria-label={t("notification.dismiss")}
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
