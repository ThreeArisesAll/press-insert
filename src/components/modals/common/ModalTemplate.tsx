import React, { ReactNode, useCallback, useEffect, useRef } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { X } from "../../Icon";
import {
  MODAL_CENTERED_WRAPPER_CLASS,
  MODAL_CLOSE_BUTTON_CLASS,
  MODAL_CONTENT_BASE_CLASS,
  MODAL_OVERLAY_BASE_CLASS,
} from "./modalStyles";
import { useI18n } from "../../../i18n";
import { playSound, getLastPlayedSoundPath, getPlayCounter } from "../../../utils/sound";

export interface ModalTemplateProps {
  isOpen: boolean;
  onClose: () => void;
  title: ReactNode;
  description?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  className?: string;
  bodyClassName?: string;
  showCloseButton?: boolean;
  maxWidth?: "sm" | "md" | "lg" | "xl" | "full";
  closeAriaLabel?: string;
  onOpenChange?: (open: boolean) => void;
  titleAlign?: "left" | "center";
  onKeyDown?: React.KeyboardEventHandler<HTMLDivElement>;
  onConfirmShortcut?: () => void;
  isConfirmShortcutDisabled?: boolean;
  onSuccess?: () => void;
  onEscapeKeyDown?: (event: KeyboardEvent) => void;
  closeSound?: string;
  fullscreen?: boolean;
  onCloseButtonClick?: () => void;
}

export const ModalTemplate: React.FC<ModalTemplateProps> = ({
  isOpen,
  onClose,
  title,
  children,
  footer,
  className = "",
  bodyClassName = "",
  showCloseButton = true,
  maxWidth = "lg",
  closeAriaLabel: closeAriaLabelProp,
  onOpenChange,
  titleAlign = "left",
  onKeyDown,
  onConfirmShortcut,
  isConfirmShortcutDisabled = false,
  onSuccess,
  onEscapeKeyDown,
  closeSound,
  fullscreen = false,
  onCloseButtonClick,
}) => {
  const { t } = useI18n();
  const closeAriaLabel = closeAriaLabelProp ?? t("modalTemplate.close");
  const contentRef = useRef<HTMLDivElement | null>(null);
  const cancelJustPlayedRef = useRef(false);
  const wasOpenRef = useRef(false);
  // ponytail: snapshot the global play counter when this modal opens, so the
  // close-sound suppression only fires when a success was played during THIS
  // modal's lifetime — not a stale success left over from elsewhere in the app.
  const openedPlayCounterRef = useRef(0);
  const closeSoundRef = useRef(closeSound);
  closeSoundRef.current = closeSound;
  const maxWidthClass = {
    sm: "max-w-sm mx-auto",
    md: "max-w-md mx-auto",
    lg: "max-w-lg mx-auto",
    xl: "max-w-xl mx-auto",
    full: "max-w-[90vw] mx-auto",
  }[maxWidth];

  const titleAlignClass = { left: "", center: "text-center" }[titleAlign];

  useEffect(() => {
    if (isOpen) {
      wasOpenRef.current = true;
      openedPlayCounterRef.current = getPlayCounter();
    }
  }, [isOpen]);

  const successPlayedSinceOpen = () => {
    const lastSound = getLastPlayedSoundPath();
    return getPlayCounter() !== openedPlayCounterRef.current && !!lastSound?.includes("success");
  };

  useEffect(() => {
    return () => {
      if (cancelJustPlayedRef.current) return;
      if (!wasOpenRef.current) return;
      if (!successPlayedSinceOpen()) {
        playSound(closeSoundRef.current ?? "/sounds/cancel-1.mp3");
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleOpenChange = (open: boolean) => {
    if (!open) {
      if (!successPlayedSinceOpen()) {
        playSound(closeSoundRef.current ?? "/sounds/cancel-1.mp3");
      }
      cancelJustPlayedRef.current = true;
      onClose();
    }
    onOpenChange?.(open);
  };

  const handleKeyDown: React.KeyboardEventHandler<HTMLDivElement> = (event) => {
    onKeyDown?.(event);
    if (event.defaultPrevented) {
      return;
    }

    const isComposing = "isComposing" in event.nativeEvent && Boolean(event.nativeEvent.isComposing);
    if (isComposing) {
      return;
    }

    if (onConfirmShortcut && !isConfirmShortcutDisabled && (event.ctrlKey || event.metaKey) && event.key === "Enter") {
      event.preventDefault();
      if (onSuccess) {
        handleSuccess();
      } else {
        onConfirmShortcut();
      }
    }
  };

  const handleOpenAutoFocus = useCallback((event: Event) => {
    const contentElement = contentRef.current;
    if (!contentElement) {
      return;
    }

    const preferredTarget = contentElement.querySelector<HTMLElement>("[data-modal-autofocus], [autofocus]");

    event.preventDefault();

    if (preferredTarget && !preferredTarget.hasAttribute("data-modal-close-button")) {
      preferredTarget.focus();
      return;
    }

    contentElement.focus();
  }, []);

  const handleSuccess = useCallback(() => {
    if (onSuccess) {
      playSound("/sounds/success-3.mp3");
      onSuccess();
    }
  }, [onSuccess]);

  const fallbackDescription =
    typeof title === "string" ? t("modalTemplate.dialogFor", { title }) : t("modalTemplate.dialogContent");

  return (
    <Dialog.Root open={isOpen} onOpenChange={handleOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className={`${MODAL_OVERLAY_BASE_CLASS}`} />
        <Dialog.Content asChild onOpenAutoFocus={handleOpenAutoFocus} onEscapeKeyDown={onEscapeKeyDown}>
          <div
            ref={contentRef}
            className={
              fullscreen ?
                `fixed inset-0 z-50 flex flex-col h-screen w-screen rounded-none overflow-hidden bg-background perfect-flat ${className}`
              : `${MODAL_CENTERED_WRAPPER_CLASS} ${MODAL_CONTENT_BASE_CLASS} ${maxWidthClass} ${className}`
            }
            role="dialog"
            aria-modal="true"
            onKeyDown={handleKeyDown}
          >
            <Dialog.Title
              className={`flex items-center justify-center gap-2 font-semibold uppercase text-foreground ${titleAlignClass} ${
                fullscreen ? "shrink-0 p-4 mb-0" : "mb-4"
              }`}
            >
              <span className="grid grid-cols-2 gap-1" aria-hidden="true">
                {Array.from({ length: 6 }, (_, i) => (
                  <span key={i} className="w-0.5 h-0.5 rounded-full bg-foreground-variant" />
                ))}
              </span>
              <span>{title}</span>
              <span className="grid grid-cols-2 gap-1" aria-hidden="true">
                {Array.from({ length: 6 }, (_, i) => (
                  <span key={i} className="w-0.5 h-0.5 rounded-full bg-foreground-variant" />
                ))}
              </span>
            </Dialog.Title>

            {showCloseButton &&
              (onCloseButtonClick ?
                <button
                  type="button"
                  className={MODAL_CLOSE_BUTTON_CLASS}
                  aria-label={closeAriaLabel}
                  data-modal-close-button
                  onClick={onCloseButtonClick}
                >
                  <X className="w-5 h-5" />
                </button>
              : <Dialog.Close className={MODAL_CLOSE_BUTTON_CLASS} aria-label={closeAriaLabel} data-modal-close-button>
                  <X className="w-5 h-5" />
                </Dialog.Close>)}

            <div
              className={fullscreen ? `flex flex-col flex-1 min-h-0 ${bodyClassName}` : `space-y-4 ${bodyClassName}`}
            >
              {children}
            </div>

            {footer && <div className={fullscreen ? "shrink-0" : "space-y-2 mt-4"}>{footer}</div>}
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
};

export interface ModalSectionProps {
  children: ReactNode;
  className?: string;
}

export const ModalSection: React.FC<ModalSectionProps> = ({ children, className = "" }) => {
  return <div className={`space-y-4 ${className}`}>{children}</div>;
};

export interface ModalActionsProps {
  children: ReactNode;
  align?: "left" | "center" | "right";
  className?: string;
}

export const ModalActions: React.FC<ModalActionsProps> = ({ children, align = "right", className = "" }) => {
  const actionChildren = React.Children.toArray(children).filter((child) =>
    typeof child === "string" ? child.trim().length > 0 : true,
  );
  const elementChildren = actionChildren.filter((child): child is React.ReactElement<{ className?: string }> =>
    React.isValidElement(child),
  );
  const hasPairedActions = actionChildren.length === 2 && elementChildren.length === 2;
  const alignClass = { left: "justify-start", center: "justify-center", right: "justify-end" }[align];
  const gapClass = hasPairedActions ? "gap-0" : "gap-2";
  const renderedChildren =
    hasPairedActions ?
      elementChildren.map((child, index) => {
        const pairedCornerClass = index === 0 ? "rounded-l-xl rounded-r-none" : "rounded-r-xl rounded-l-none";

        return React.cloneElement(child, {
          className: [child.props.className, pairedCornerClass].filter(Boolean).join(" "),
        });
      })
    : actionChildren;

  return <div className={`flex items-center ${alignClass} ${gapClass} w-full ${className}`}>{renderedChildren}</div>;
};

export interface ModalButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: "secondary" | "surface" | "destructive";
  children: ReactNode;
  fullWidth?: boolean;
}

export const ModalButton: React.FC<ModalButtonProps> = ({
  variant = "secondary",
  children,
  className = "",
  disabled,
  fullWidth = true,
  ...props
}) => {
  const baseClasses =
    "flex items-center justify-center gap-1 px-3 py-2 text-foreground uppercase rounded-sm transition-colors duration-200 perfect-flat";
  const variantClasses = {
    secondary: "bg-secondary hover:bg-primary",
    surface: "bg-surface hover:bg-surface-variant",
    destructive: "bg-destructive/60 hover:bg-destructive",
  }[variant];
  const disabledClasses = disabled ? "opacity-40 cursor-not-allowed" : "opacity-100 cursor-pointer";
  const widthClass = fullWidth ? "w-full" : "";

  return (
    <button
      className={`${baseClasses} ${variantClasses} ${disabledClasses} ${widthClass} ${className}`}
      disabled={disabled}
      {...props}
    >
      {children}
    </button>
  );
};

export default ModalTemplate;
