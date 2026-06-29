export const MODAL_OVERLAY_BASE_CLASS = "fixed inset-0 z-50 bg-black/80";

export const MODAL_CENTERED_WRAPPER_CLASS = `
  fixed left-1/2 top-1/2 z-50 -translate-x-1/2 -translate-y-1/2
  w-full mx-4 max-h-[90vh]
`;

export const MODAL_CONTENT_BASE_CLASS = `
  bg-background rounded-2xl
  p-4 max-h-[90vh] overflow-y-auto scrollbar-hide
  perfect-flat
`;

export const MODAL_CENTERED_CONTENT_BASE_CLASS = MODAL_CENTERED_WRAPPER_CLASS;

export const MODAL_SURFACE_BASE_CLASS = MODAL_CONTENT_BASE_CLASS;

export const MODAL_CLOSE_BUTTON_BASE_CLASS = `
  p-2 rounded-full bg-surface hover:bg-primary text-foreground transition-colors duration-200 perfect-flat
`;

export const MODAL_CLOSE_BUTTON_CLASS = `
  absolute right-4 top-2.5
  ${MODAL_CLOSE_BUTTON_BASE_CLASS}
`;

export const MODAL_FOOTER_BUTTON_CLASS =
  "flex items-center justify-center gap-1 !p-4 text-foreground uppercase rounded-xl transition-colors duration-200 perfect-flat";
