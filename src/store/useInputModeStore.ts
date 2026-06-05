/**
 * Input mode state slice.
 *
 * Owns transient keyboard input state used by the quick insert and combo insert
 * flows: locate mode, typed buffer and the active input mode enum. None of this
 * state is persisted because it is a runtime session detail.
 */

import { create } from "zustand";
import type { InputMode } from "../types";

export interface InputModeStoreState {
  inputMode: InputMode;
  inputBuffer: string;
  isLocateMode: boolean;

  setInputMode: (mode: InputMode) => void;
  setInputBuffer: (buffer: string) => void;
  appendInputBuffer: (char: string) => void;
  backspaceInputBuffer: () => void;
  clearInputBuffer: () => void;
  setIsLocateMode: (mode: boolean) => void;
  resetInputState: () => void;
}

export const useInputModeStore = create<InputModeStoreState>()((set) => ({
  inputMode: "normal",
  inputBuffer: "",
  isLocateMode: false,

  setInputMode: (inputMode) => set({ inputMode }),
  setInputBuffer: (inputBuffer) => set({ inputBuffer }),
  appendInputBuffer: (char) => set((state) => ({ inputBuffer: state.inputBuffer + char })),
  backspaceInputBuffer: () => set((state) => ({ inputBuffer: state.inputBuffer.slice(0, -1) })),
  clearInputBuffer: () => set({ inputBuffer: "" }),
  setIsLocateMode: (isLocateMode) => set({ isLocateMode }),
  resetInputState: () => set({ inputMode: "normal", inputBuffer: "" }),
}));

export const useInputMode = () => useInputModeStore((state) => state.inputMode);
export const useInputBuffer = () => useInputModeStore((state) => state.inputBuffer);
export const useIsLocateMode = () => useInputModeStore((state) => state.isLocateMode);

export const useInputActions = () =>
  useInputModeStore((state) => ({
    setInputMode: state.setInputMode,
    setInputBuffer: state.setInputBuffer,
    appendInputBuffer: state.appendInputBuffer,
    backspaceInputBuffer: state.backspaceInputBuffer,
    clearInputBuffer: state.clearInputBuffer,
    resetInputState: state.resetInputState,
    setIsLocateMode: state.setIsLocateMode,
  }));
