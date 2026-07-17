import { useI18n } from "../i18n";
import { useNotificationStore } from "../store/useNotificationStore";
import { X } from "./Icon";

const notificationTypeStyles = {
  info: "bg-border/80 hover:bg-border backdrop-blur-[2px] text-background",
  error: "bg-destructive/80 hover:bg-destructive backdrop-blur-[2px] text-background",
} as const;

export function NotificationCenter() {
  const { t } = useI18n();
  const notifications = useNotificationStore((state) => state.notifications);
  const dismiss = useNotificationStore((state) => state.dismiss);
  const pauseAutoDismiss = useNotificationStore((state) => state.pauseAutoDismiss);
  const resumeAutoDismiss = useNotificationStore((state) => state.resumeAutoDismiss);

  if (notifications.length === 0) {
    return null;
  }

  return (
    <div className="fixed bottom-2 left-0 z-40 w-full max-w-[90vw] px-2 pointer-events-none">
      <div className="flex flex-col items-start gap-1.5">
        {notifications.map((notification) => (
          <div
            key={notification.id}
            className={`w-fit max-w-full rounded-xl p-3 transition-colors duration-200 pointer-events-auto perfect-flat ${notificationTypeStyles[notification.type]}`}
            role={notification.type === "error" ? "alert" : "status"}
            aria-live={notification.type === "error" ? "assertive" : "polite"}
            onMouseEnter={() => notifications.forEach((n) => pauseAutoDismiss(n.id))}
            onMouseLeave={() => notifications.forEach((n) => resumeAutoDismiss(n.id))}
          >
            <div className="flex items-start gap-1.5">
              <button
                type="button"
                onClick={() => dismiss(notification.id)}
                className="flex items-center justify-center p-1 rounded-full bg-foreground text-background hover:bg-primary transition-colors duration-200 perfect-flat flex-shrink-0"
                aria-label={t("notification.dismiss")}
              >
                <X className="h-3 w-3" />
              </button>
              <p className="text-xs break-words flex-1 mt-0.5">{notification.message}</p>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
