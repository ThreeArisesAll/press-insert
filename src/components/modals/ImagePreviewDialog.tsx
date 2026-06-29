import React from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { X } from "../Icon";
import { useI18n } from "../../i18n";

interface ImagePreviewDialogProps {
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
  imageSrc: string;
  alt?: string;
  title?: string;
  closeAriaLabel?: string;
}

export const ImagePreviewDialog: React.FC<ImagePreviewDialogProps> = ({
  isOpen,
  onOpenChange,
  imageSrc,
  alt: altProp,
  title: titleProp,
  closeAriaLabel: closeAriaLabelProp,
}) => {
  const { t } = useI18n();
  const title = titleProp ?? t("previewDialog.fileTitle");
  const alt = altProp ?? t("previewDialog.imageLabel");
  const closeAriaLabel = closeAriaLabelProp ?? t("previewDialog.closePreview");

  if (!imageSrc) {
    return null;
  }

  return (
    <Dialog.Root open={isOpen} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay
          className="
            fixed inset-0 z-[70] bg-black/80
          "
          onPointerDown={(event) => event.stopPropagation()}
          onMouseDown={(event) => event.stopPropagation()}
          onClick={(event) => {
            event.stopPropagation();
            onOpenChange(false);
          }}
        />
        <Dialog.Content
          className="
            fixed inset-0 z-[80] flex items-center justify-center p-4 perfect-flat
          "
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
          <Dialog.Title className="sr-only">{title}</Dialog.Title>

          <Dialog.Close asChild>
            <button
              type="button"
              className="
                absolute right-4 top-4 perfect-flat rounded-full p-2
                bg-surface text-foreground hover:bg-primary
                transition-colors duration-200
              "
              aria-label={closeAriaLabel}
            >
              <X className="w-5 h-5" />
            </button>
          </Dialog.Close>

          <img
            src={imageSrc}
            alt={alt}
            className="max-h-[90vh] max-w-[90vw] object-contain rounded-2xl overflow-hidden perfect-flat"
            onError={() => onOpenChange(false)}
          />
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
};

export default ImagePreviewDialog;
