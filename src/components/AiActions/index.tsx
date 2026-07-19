import React, { useEffect, useImperativeHandle, useState } from "react";
import { useI18n } from "../../i18n";
import { Tooltip } from "../Tooltip";
import { AiActionsIcon } from "../Icon";
import { useAiActions } from "./useAiActions";
import { AiActionMenu } from "./AiActionMenu";
import { AiResultPanel } from "./AiResultPanel";
import type { AiActionsProps, AiActionsHandle } from "./types";
export { resolveAiMenuOptions } from "./menuOptions";
export type { AiActionsHandle, AiActionsProps };

export const AiActions = React.forwardRef<AiActionsHandle, AiActionsProps>(function AiActions(props, ref) {
  const { t } = useI18n();
  const {
    rootRef,
    isMenuOpen,
    setIsMenuOpen,
    isPanelOpen,
    setIsPanelOpen,
    activeMenuOptionId,
    selectedSaveLibraryId,
    setSelectedSaveLibraryId,
    streamResult,
    errorState,
    isStreaming,
    pendingResultAction,
    showLibrarySelector,
    sourceText,
    libraries,
    menuOptions,
    isOverlayOpen,
    activeFunctionLabel,
    rootButtonClassName,
    rootContainerClassName,
    menuContainerClassName,
    panelContainerClassName,
    menuContainerStyle,
    panelContainerStyle,
    activeMenuScrollContainer,
    activeTaskId,
    menuLayout,
    handleMenuRef,
    handleMenuScrollContainerRef,
    runAiTask,
    handleSaveAsNewContent,
    handleApplyResult,
    handleRetry,
    cancelLibrarySelector,
    panelRef,
  } = useAiActions(props);

  const ariaLabel = t("aiActions.title");

  useImperativeHandle(
    ref,
    () => ({
      runAiActionById: (optionId, options) => {
        const option = menuOptions.find((candidate) => candidate.id === optionId);
        if (!option) {
          return false;
        }
        void runAiTask(option, { bypassTriggerInterval: options?.bypassTriggerInterval ?? true });
        return true;
      },
      closeOverlays: () => {
        setIsMenuOpen(false);
        setIsPanelOpen(false);
        cancelLibrarySelector();
      },
    }),
    [cancelLibrarySelector, menuOptions, runAiTask, setIsMenuOpen, setIsPanelOpen],
  );

  const [isMenuMounted, setIsMenuMounted] = useState(false);
  const [isMenuVisible, setIsMenuVisible] = useState(false);
  useEffect(() => {
    if (isMenuOpen) {
      setIsMenuMounted(true);
      const rafId = requestAnimationFrame(() => setIsMenuVisible(true));
      return () => cancelAnimationFrame(rafId);
    }
    setIsMenuVisible(false);
    const timerId = window.setTimeout(() => setIsMenuMounted(false), 200);
    return () => clearTimeout(timerId);
  }, [isMenuOpen]);

  const triggerButton = (
    <button
      type="button"
      className={rootButtonClassName}
      onClick={(event) => {
        event.stopPropagation();
        setIsMenuOpen((previous) => !previous);
      }}
      aria-haspopup="menu"
      aria-expanded={isMenuOpen}
      aria-label={ariaLabel}
    >
      <AiActionsIcon className="w-3 h-3" />
    </button>
  );

  return (
    <div ref={rootRef} className={rootContainerClassName}>
      {isOverlayOpen ? triggerButton : <Tooltip content={t("aiActions.title")}>{triggerButton}</Tooltip>}

      {isMenuMounted && (
        <AiActionMenu
          menuRef={handleMenuRef}
          menuContainerClassName={`${menuContainerClassName} transition-opacity duration-200 ${
            isMenuVisible ? "opacity-100 pointer-events-auto" : "opacity-0 pointer-events-none"
          }`}
          ariaHidden={!isMenuVisible}
          menuContainerStyle={menuContainerStyle}
          scrollContainerRef={handleMenuScrollContainerRef}
          activeMenuScrollContainer={activeMenuScrollContainer}
          menuLayout={menuLayout}
          menuOptions={menuOptions}
          activeMenuOptionId={activeMenuOptionId}
          onSelectOption={(option) => {
            void runAiTask(option);
          }}
        />
      )}

      {isPanelOpen && (
        <AiResultPanel
          panelRef={panelRef}
          panelContainerClassName={panelContainerClassName}
          panelContainerStyle={panelContainerStyle}
          activeFunctionLabel={activeFunctionLabel}
          sourceText={sourceText}
          streamResult={streamResult}
          errorState={errorState}
          isStreaming={isStreaming}
          activeTaskId={activeTaskId}
          pendingResultAction={pendingResultAction}
          showLibrarySelector={showLibrarySelector}
          libraries={libraries}
          selectedSaveLibraryId={selectedSaveLibraryId}
          isSelectedLibraryValid={
            selectedSaveLibraryId !== null && libraries.some((lib) => lib.id === selectedSaveLibraryId)
          }
          onClose={() => {
            setIsPanelOpen(false);
            setIsMenuOpen(false);
            cancelLibrarySelector();
          }}
          onRetry={handleRetry}
          onApplyResult={handleApplyResult}
          onSaveAsNewContent={handleSaveAsNewContent}
          onLibrarySelect={(id) => setSelectedSaveLibraryId(id)}
          onCancelLibrarySelector={cancelLibrarySelector}
        />
      )}
    </div>
  );
});

AiActions.displayName = "AiActions";

export default AiActions;
