import { useI18n } from "../i18n";
import { useNotificationStore } from "../store/useNotificationStore";
import { X } from "./Icon";

const notificationTypeStyles = {
  info: "bg-surface/90 text-foreground",
  error: "bg-destructive/90 text-foreground",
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
            className={`w-fit max-w-full rounded-xl px-3 py-2 pointer-events-auto perfect-flat ${notificationTypeStyles[notification.type]}`}
            role={notification.type === "error" ? "alert" : "status"}
            aria-live={notification.type === "error" ? "assertive" : "polite"}
          >
            <div className="flex items-start gap-1.5">
              <p className="text-xs break-words flex-1">{notification.message}</p>
              <button
                type="button"
                onClick={() => dismiss(notification.id)}
                className="flex items-center justify-center mt-0.5 p-0.5 rounded-full bg-foreground text-background hover:bg-primary transition-colors duration-200 perfect-flat flex-shrink-0"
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
