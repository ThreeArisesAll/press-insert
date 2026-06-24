export const MODAL_OVERLAY_BASE_CLASS = "fixed inset-0 z-50 bg-black/80 transition-colors duration-200";

export const MODAL_OVERLAY_STATE_CLASS = `
  data-[state=open]:animate-in data-[state=closed]:animate-out
  data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0
`;

export const MODAL_CENTERED_WRAPPER_CLASS = `
  fixed left-1/2 top-1/2 z-50 -translate-x-1/2 -translate-y-1/2
  w-full mx-4 max-h-[90vh]
`;

export const MODAL_CONTENT_BASE_CLASS = `
  bg-background rounded-2xl
  transition-colors duration-200
  p-4 max-h-[90vh] overflow-y-auto scrollbar-hide
  perfect-flat
`;

export const MODAL_CENTERED_CONTENT_BASE_CLASS = MODAL_CENTERED_WRAPPER_CLASS;

export const MODAL_SURFACE_BASE_CLASS = MODAL_CONTENT_BASE_CLASS;

export const MODAL_CONTENT_STATE_CLASS = `
  data-[state=open]:animate-in data-[state=closed]:animate-out
  data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0
  data-[state=closed]:zoom-out-95 data-[state=open]:zoom-in-95
  data-[state=closed]:slide-out-to-left-1/2 data-[state=closed]:slide-out-to-top-[45%]
  data-[state=open]:slide-in-from-left-1/2 data-[state=open]:slide-in-from-top-[45%]
`;

export const MODAL_CLOSE_BUTTON_BASE_CLASS = `
  p-2 rounded-lg bg-surface hover:bg-primary text-foreground transition-colors duration-200
  cursor-pointer perfect-flat
`;

export const MODAL_CLOSE_BUTTON_CLASS = `
  absolute right-4 top-3
  ${MODAL_CLOSE_BUTTON_BASE_CLASS}
`;

export const MODAL_FOOTER_BUTTON_CLASS =
  "flex items-center justify-center gap-1 !p-4 text-foreground uppercase rounded-sm transition-colors duration-200 perfect-flat";
