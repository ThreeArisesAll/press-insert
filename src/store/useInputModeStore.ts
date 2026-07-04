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
  setIsLocateMode: (mode: boolean) => void;
}

export const useInputModeStore = create<InputModeStoreState>()((set) => ({
  inputMode: "normal",
  inputBuffer: "",
  isLocateMode: false,

  setInputMode: (inputMode) => set({ inputMode }),
  setInputBuffer: (inputBuffer) => set({ inputBuffer }),
  setIsLocateMode: (isLocateMode) => set({ isLocateMode }),
}));
