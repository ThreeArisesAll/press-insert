import { useLayoutEffect, useMemo, useRef, useState, useCallback } from "react";
import { calculateMenuLayout, calculatePanelLayout, resolveClampedOverlayPosition } from "./layout";
import { PANEL_WIDTH_CLASS } from "./constants";
import type { OverlayDirection, MenuLayout, PanelLayout } from "./types";

interface UseAiOverlayLayoutParams {
  isMenuOpen: boolean;
  isPanelOpen: boolean;
  activeMenuOptionId: string | null;
  buttonClassName: string;
  isOverlayOpen: boolean;
}

export interface UseAiOverlayLayoutReturn {
  rootRef: React.RefObject<HTMLDivElement | null>;
  menuRef: React.RefObject<HTMLDivElement | null>;
  panelRef: React.RefObject<HTMLDivElement | null>;
  activeMenuScrollContainer: HTMLDivElement | null;
  menuDirection: OverlayDirection;
  panelDirection: OverlayDirection;
  menuLayout: MenuLayout;
  panelLayout: PanelLayout;
  menuButtonClasses: { active: string; inactive: string };
  rootButtonClassName: string;
  rootContainerClassName: string;
  menuContainerClassName: string;
  panelContainerClassName: string;
  menuContainerStyle: React.CSSProperties;
  panelContainerStyle: React.CSSProperties;
  handleMenuRef: (node: HTMLDivElement | null) => void;
  handleMenuScrollContainerRef: (node: HTMLDivElement | null) => void;
}

export function useAiOverlayLayout({
  isMenuOpen,
  isPanelOpen,
  activeMenuOptionId,
  buttonClassName,
  isOverlayOpen,
}: UseAiOverlayLayoutParams): UseAiOverlayLayoutReturn {
  const [menuDirection, setMenuDirection] = useState<OverlayDirection>("down");
  const [panelDirection, setPanelDirection] = useState<OverlayDirection>("down");
  const [menuLayout, setMenuLayout] = useState<MenuLayout>({ top: 16, left: 16, maxHeight: 136 });
  const [panelLayout, setPanelLayout] = useState<PanelLayout>({ top: 16, left: 16, maxHeight: 420 });
  const [activeMenuScrollContainer, setActiveMenuScrollContainer] = useState<HTMLDivElement | null>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const lockedPanelDirectionRef = useRef<OverlayDirection | null>(null);

  const handleMenuRef = useCallback((node: HTMLDivElement | null) => {
    menuRef.current = node;
  }, []);

  const handleMenuScrollContainerRef = useCallback((node: HTMLDivElement | null) => {
    setActiveMenuScrollContainer((previous) => (previous === node ? previous : node));
  }, []);

  const menuButtonClasses = useMemo(
    () => ({
      active:
        "w-full px-3 py-2 text-left text-xs transition-colors duration-200 perfect-flat flex items-center gap-2 bg-secondary font-bold text-foreground",
      inactive:
        "w-full px-3 py-2 text-left text-xs transition-colors duration-200 perfect-flat flex items-center gap-2 text-foreground/70 hover:bg-primary",
    }),
    [],
  );

  const rootButtonClassName = useMemo(
    () => `${buttonClassName} ${isOverlayOpen ? "bg-surface-variant text-foreground" : ""}`.trim(),
    [buttonClassName, isOverlayOpen],
  );

  const rootContainerClassName = useMemo(
    () => (isOverlayOpen ? "relative z-50" : "relative"),
    [isOverlayOpen],
  );

  const menuContainerClassName = useMemo(
    () =>
      `fixed z-[1200] w-40 overflow-hidden rounded-xl border border-border/20 bg-surface-variant perfect-flat ${
        menuDirection === "down" ? "origin-top-right" : "origin-bottom-right"
      }`,
    [menuDirection],
  );

  const panelContainerClassName = useMemo(
    () =>
      `fixed z-[1200] ${PANEL_WIDTH_CLASS} overflow-y-auto rounded-xl border border-border/20 bg-surface-variant p-3 scrollbar-hide ${
        panelDirection === "down" ? "origin-top-right" : "origin-bottom-right"
      }`,
    [panelDirection],
  );

  const panelContainerStyle = useMemo<React.CSSProperties>(
    () => ({ top: `${panelLayout.top}px`, left: `${panelLayout.left}px`, maxHeight: `${panelLayout.maxHeight}px` }),
    [panelLayout.left, panelLayout.maxHeight, panelLayout.top],
  );

  const menuContainerStyle = useMemo<React.CSSProperties>(
    () => ({ top: `${menuLayout.top}px`, left: `${menuLayout.left}px`, maxHeight: `${menuLayout.maxHeight}px` }),
    [menuLayout.left, menuLayout.maxHeight, menuLayout.top],
  );

  const getViewportHeight = useCallback(
    () => window.innerHeight || document.documentElement.clientHeight || 0,
    [],
  );
  const getViewportWidth = useCallback(
    () => window.innerWidth || document.documentElement.clientWidth || 0,
    [],
  );

  const updateMenuDirection = useCallback(() => {
    if (!rootRef.current) return;
    const triggerRect = rootRef.current.getBoundingClientRect();
    const { direction, layout } = calculateMenuLayout(
      triggerRect,
      menuRef.current,
      getViewportHeight(),
      getViewportWidth(),
    );
    setMenuDirection(direction);
    setMenuLayout(layout);
  }, [getViewportHeight, getViewportWidth]);

  const updatePanelDirection = useCallback(
    (options?: { allowFlip?: boolean }) => {
      if (!rootRef.current) return;
      const triggerRect = rootRef.current.getBoundingClientRect();
      const { direction, layout, shouldLockDirection } = calculatePanelLayout(
        triggerRect,
        panelRef.current,
        getViewportHeight(),
        getViewportWidth(),
        lockedPanelDirectionRef.current,
        options?.allowFlip ?? false,
      );
      if (shouldLockDirection) {
        lockedPanelDirectionRef.current = direction;
      }
      setPanelDirection(direction);
      setPanelLayout(layout);
    },
    [getViewportHeight, getViewportWidth],
  );

  // Reset locked direction when panel closes
  useLayoutEffect(() => {
    if (isPanelOpen) return;
    lockedPanelDirectionRef.current = null;
  }, [isPanelOpen]);

  // Menu positioning effect
  useLayoutEffect(() => {
    if (!isMenuOpen) return;

    let rafId1: number | null = null;
    let rafId2: number | null = null;

    rafId1 = requestAnimationFrame(() => {
      rafId2 = requestAnimationFrame(() => {
        updateMenuDirection();
      });
    });

    const handleReposition = () => {
      updateMenuDirection();
    };

    window.addEventListener("resize", handleReposition);
    window.addEventListener("scroll", handleReposition, true);

    let resizeObserver: ResizeObserver | null = null;
    if (menuRef.current) {
      resizeObserver = new ResizeObserver(() => {
        updateMenuDirection();
      });
      resizeObserver.observe(menuRef.current);
    }

    return () => {
      if (rafId1 !== null) cancelAnimationFrame(rafId1);
      if (rafId2 !== null) cancelAnimationFrame(rafId2);
      window.removeEventListener("resize", handleReposition);
      window.removeEventListener("scroll", handleReposition, true);
      resizeObserver?.disconnect();
    };
  }, [isMenuOpen, updateMenuDirection]);

  // Menu position clamp effect
  useLayoutEffect(() => {
    if (!isMenuOpen || !menuRef.current) return;

    const menuRect = menuRef.current.getBoundingClientRect();
    const nextPosition = resolveClampedOverlayPosition(
      menuRect.left,
      menuRect.top,
      menuRect.width || 160,
      menuRect.height || 136,
      getViewportWidth(),
      getViewportHeight(),
    );

    setMenuLayout((previous) => {
      if (previous.left === nextPosition.left && previous.top === nextPosition.top) {
        return previous;
      }
      return { ...previous, left: nextPosition.left, top: nextPosition.top };
    });
  }, [getViewportHeight, getViewportWidth, isMenuOpen, menuLayout.left, menuLayout.maxHeight, menuLayout.top]);

  // Panel positioning effect
  useLayoutEffect(() => {
    if (!isPanelOpen) return;

    let rafId1: number | null = null;
    let rafId2: number | null = null;

    rafId1 = requestAnimationFrame(() => {
      rafId2 = requestAnimationFrame(() => {
        updatePanelDirection({ allowFlip: false });
      });
    });

    const handleReposition = () => {
      updatePanelDirection({ allowFlip: true });
    };

    window.addEventListener("resize", handleReposition);
    window.addEventListener("scroll", handleReposition, true);

    let resizeObserver: ResizeObserver | null = null;
    if (panelRef.current) {
      resizeObserver = new ResizeObserver(() => {
        updatePanelDirection({ allowFlip: false });
      });
      resizeObserver.observe(panelRef.current);
    }

    return () => {
      if (rafId1 !== null) cancelAnimationFrame(rafId1);
      if (rafId2 !== null) cancelAnimationFrame(rafId2);
      window.removeEventListener("resize", handleReposition);
      window.removeEventListener("scroll", handleReposition, true);
      resizeObserver?.disconnect();
    };
  }, [isPanelOpen, updatePanelDirection]);

  return {
    rootRef,
    menuRef,
    panelRef,
    activeMenuScrollContainer,
    menuDirection,
    panelDirection,
    menuLayout,
    panelLayout,
    menuButtonClasses,
    rootButtonClassName,
    rootContainerClassName,
    menuContainerClassName,
    panelContainerClassName,
    menuContainerStyle,
    panelContainerStyle,
    handleMenuRef,
    handleMenuScrollContainerRef,
  };
}
