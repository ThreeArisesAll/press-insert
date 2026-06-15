import React, { useEffect } from "react";
import { motion } from "framer-motion";
import { XMarkIcon } from "@heroicons/react/24/outline";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";

interface PolicyModalProps {
  isOpen: boolean;
  onClose: () => void;
  title: string;
  children: React.ReactNode;
}

const PolicyModal: React.FC<PolicyModalProps> = ({ isOpen, onClose, title, children }) => {
  // Handle ESC key to close
  useEffect(() => {
    const handleEscapeKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && isOpen) {
        onClose();
      }
    };

    if (isOpen) {
      document.addEventListener("keydown", handleEscapeKey);
      // Disable background page scroll
      document.body.style.overflow = "hidden";
    }

    return () => {
      document.removeEventListener("keydown", handleEscapeKey);
      // Restore background page scroll
      document.body.style.overflow = "unset";
    };
  }, [isOpen, onClose]);

  return (
    <Dialog open={isOpen} onOpenChange={onClose}>
      <DialogContent className="max-w-none w-[90vw] h-[90vh] p-0 gap-0 overflow-hidden flex flex-col">
        {/* Custom header */}
        <DialogHeader className="p-6 bg-background sticky top-0 z-10 flex-shrink-0 border-b border-foreground/30">
          <div className="flex items-center justify-between">
            <DialogTitle className="text-2xl font-bold text-foreground">{title}</DialogTitle>
            <button
              type="button"
              onClick={onClose}
              className="rounded-full p-2 bg-foreground hover:bg-primary text-background hover:text-foreground transition-colors duration-200 perfect-flat flex-shrink-0"
              aria-label="Close modal"
            >
              <XMarkIcon aria-hidden="true" className="h-5 w-5" />
            </button>
          </div>
        </DialogHeader>

        {/* Content area */}
        <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain bg-background">
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 20 }}
            transition={{ duration: 0.2 }}
            className="p-6"
          >
            {children}
          </motion.div>
        </div>
      </DialogContent>
    </Dialog>
  );
};

export default PolicyModal;
