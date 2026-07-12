import React, { ReactNode } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { X } from "../../Icon";
import { useI18n } from "../../../i18n";

export const PreviewDialogShell: React.FC<{
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
  children: ReactNode;
}> = ({ isOpen, onOpenChange, children }) => {
  const { t } = useI18n();
  return (
    <Dialog.Root open={isOpen} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay
          className="fixed inset-0 z-[70] bg-black/80"
          onPointerDown={(event) => event.stopPropagation()}
          onMouseDown={(event) => event.stopPropagation()}
          onClick={(event) => {
            event.stopPropagation();
            onOpenChange(false);
          }}
        />
        <Dialog.Content
          className="fixed inset-0 z-[80] flex items-center justify-center p-4 perfect-flat"
          onOpenAutoFocus={(event) => event.preventDefault()}
          onPointerDownOutside={(event) => event.preventDefault()}
          onPointerDown={(event) => event.stopPropagation()}
          onMouseDown={(event) => event.stopPropagation()}
          onClick={(event) => {
            if (event.target === event.currentTarget) {
              onOpenChange(false);
            }
            event.stopPropagation();
          }}
        >
          <Dialog.Title className="sr-only">{t("previewDialog.fileTitle")}</Dialog.Title>

          <Dialog.Close asChild>
            <button
              type="button"
              className="absolute right-4 top-4 perfect-flat rounded-full p-2 bg-surface text-foreground hover:bg-primary transition-colors duration-200"
              aria-label={t("previewDialog.closePreview")}
            >
              <X className="w-5 h-5" />
            </button>
          </Dialog.Close>

          {children}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
};
