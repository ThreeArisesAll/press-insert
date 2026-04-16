import { useState, useEffect, useCallback, useRef, useLayoutEffect } from "react";
import { calculateContentListHeight, MIN_CONTENT_LIST_HEIGHT } from "../utils/contentListLayout";
import type { ContentListCalibrationMetrics } from "../components/ContentListCalibrationTools";

const CONTENT_LIST_BOTTOM_GAP_TARGET_KEY = "press-insert-content-list-bottom-gap-target";
const CONTENT_LIST_CALIBRATION_OPEN_KEY = "press-insert-content-list-calibration-open";
const CONTENT_LIST_CALIBRATION_OVERLAY_KEY = "press-insert-content-list-calibration-overlay";
const CONTENT_LIST_BOTTOM_GAP_TARGET_DEFAULT = 0;
const CONTENT_LIST_BOTTOM_GAP_TARGET_MIN = -24;
const CONTENT_LIST_BOTTOM_GAP_TARGET_MAX = 64;

const DEFAULT_CALIBRATION_METRICS: ContentListCalibrationMetrics = {
  containerHeight: 0,
  paddingTop: 0,
  paddingBottom: 0,
  paddingLeft: 0,
  paddingRight: 0,
  availableHeight: 0,
  listHeight: 0,
  actualBottomGap: 0,
};

function clampNumber(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function getStoredNumber(key: string, fallbackValue: number): number {
  const rawValue = localStorage.getItem(key);
  if (rawValue === null) return fallbackValue;
  const parsedValue = Number(rawValue);
  return Number.isFinite(parsedValue) ? parsedValue : fallbackValue;
}

function getStoredBoolean(key: string, fallbackValue: boolean): boolean {
  const rawValue = localStorage.getItem(key);
  if (rawValue === null) return fallbackValue;
  return rawValue === "true";
}

interface UseContentListCalibrationOptions {
  isLoading: boolean;
  isDataLoading: boolean;
}

interface UseContentListCalibrationResult {
  contentListHeight: number;
  contentListBottomGapTarget: number;
  contentListCalibrationMetrics: ContentListCalibrationMetrics;
  isContentListCalibrationOpen: boolean;
  showContentListCalibrationOverlay: boolean;
  setShowContentListCalibrationOverlay: (show: boolean) => void;
  handleTargetBottomGapChange: (value: number) => void;
  handleResetCalibration: () => void;
  contentListAreaRef: React.RefObject<HTMLDivElement | null>;
}

export function useContentListCalibration({
  isLoading,
  isDataLoading,
}: UseContentListCalibrationOptions): UseContentListCalibrationResult {
  const [contentListBottomGapTarget, setContentListBottomGapTarget] = useState(() =>
    clampNumber(
      getStoredNumber(CONTENT_LIST_BOTTOM_GAP_TARGET_KEY, CONTENT_LIST_BOTTOM_GAP_TARGET_DEFAULT),
      CONTENT_LIST_BOTTOM_GAP_TARGET_MIN,
      CONTENT_LIST_BOTTOM_GAP_TARGET_MAX
    )
  );
  const [isContentListCalibrationOpen, setIsContentListCalibrationOpen] = useState(() =>
    getStoredBoolean(CONTENT_LIST_CALIBRATION_OPEN_KEY, false)
  );
  const [showContentListCalibrationOverlay, setShowContentListCalibrationOverlay] = useState(() =>
    getStoredBoolean(CONTENT_LIST_CALIBRATION_OVERLAY_KEY, true)
  );
  const [contentListHeight, setContentListHeight] = useState(MIN_CONTENT_LIST_HEIGHT);
  const [contentListCalibrationMetrics, setContentListCalibrationMetrics] =
    useState<ContentListCalibrationMetrics>(DEFAULT_CALIBRATION_METRICS);
  const contentListAreaRef = useRef<HTMLDivElement | null>(null);

  // Persist bottom gap target
  useEffect(() => {
    localStorage.setItem(CONTENT_LIST_BOTTOM_GAP_TARGET_KEY, String(contentListBottomGapTarget));
  }, [contentListBottomGapTarget]);

  // Persist calibration open state
  useEffect(() => {
    localStorage.setItem(CONTENT_LIST_CALIBRATION_OPEN_KEY, String(isContentListCalibrationOpen));
  }, [isContentListCalibrationOpen]);

  // Persist overlay visibility
  useEffect(() => {
    localStorage.setItem(
      CONTENT_LIST_CALIBRATION_OVERLAY_KEY,
      String(showContentListCalibrationOverlay)
    );
  }, [showContentListCalibrationOverlay]);

  // Ctrl+Shift+L toggles calibration panel
  useEffect(() => {
    const handleCalibrationToggle = (event: KeyboardEvent) => {
      const activeElement = document.activeElement as HTMLElement | null;
      const isTypingElement =
        activeElement?.tagName === "INPUT" ||
        activeElement?.tagName === "TEXTAREA" ||
        activeElement?.isContentEditable;

      if (isTypingElement) {
        return;
      }

      if (event.ctrlKey && event.shiftKey && event.key.toLowerCase() === "l") {
        event.preventDefault();
        setIsContentListCalibrationOpen((isOpen) => !isOpen);
      }
    };

    window.addEventListener("keydown", handleCalibrationToggle);
    return () => window.removeEventListener("keydown", handleCalibrationToggle);
  }, []);

  // Measure content list area and compute layout
  useLayoutEffect(() => {
    const contentListArea = contentListAreaRef.current;
    if (!contentListArea) {
      setContentListHeight((currentHeight) =>
        currentHeight === MIN_CONTENT_LIST_HEIGHT ? currentHeight : MIN_CONTENT_LIST_HEIGHT
      );
      return;
    }

    const updateHeight = () => {
      const style = window.getComputedStyle(contentListArea);
      const paddingTop = Number.parseFloat(style.paddingTop) || 0;
      const paddingBottom = Number.parseFloat(style.paddingBottom) || 0;
      const paddingLeft = Number.parseFloat(style.paddingLeft) || 0;
      const paddingRight = Number.parseFloat(style.paddingRight) || 0;
      const availableHeight = Math.floor(
        Math.max(0, contentListArea.clientHeight - paddingTop - paddingBottom)
      );
      const nextHeight = calculateContentListHeight(
        contentListArea.clientHeight,
        paddingTop,
        paddingBottom,
        MIN_CONTENT_LIST_HEIGHT,
        contentListBottomGapTarget
      );
      const actualBottomGap = Math.max(0, availableHeight - nextHeight);

      setContentListHeight((currentHeight) =>
        currentHeight === nextHeight ? currentHeight : nextHeight
      );

      setContentListCalibrationMetrics({
        containerHeight: contentListArea.clientHeight,
        paddingTop,
        paddingBottom,
        paddingLeft,
        paddingRight,
        availableHeight,
        listHeight: nextHeight,
        actualBottomGap,
      });
    };

    updateHeight();

    if (typeof ResizeObserver !== "undefined") {
      const observer = new ResizeObserver(updateHeight);
      observer.observe(contentListArea);
      return () => observer.disconnect();
    }

    window.addEventListener("resize", updateHeight);
    return () => window.removeEventListener("resize", updateHeight);
  }, [contentListBottomGapTarget, isLoading, isDataLoading]);

  const handleTargetBottomGapChange = useCallback((value: number) => {
    setContentListBottomGapTarget(
      clampNumber(value, CONTENT_LIST_BOTTOM_GAP_TARGET_MIN, CONTENT_LIST_BOTTOM_GAP_TARGET_MAX)
    );
  }, []);

  const handleResetCalibration = useCallback(() => {
    setContentListBottomGapTarget(CONTENT_LIST_BOTTOM_GAP_TARGET_DEFAULT);
    setShowContentListCalibrationOverlay(true);
  }, []);

  return {
    contentListHeight,
    contentListBottomGapTarget,
    contentListCalibrationMetrics,
    isContentListCalibrationOpen,
    showContentListCalibrationOverlay,
    setShowContentListCalibrationOverlay,
    handleTargetBottomGapChange,
    handleResetCalibration,
    contentListAreaRef,
  };
}
