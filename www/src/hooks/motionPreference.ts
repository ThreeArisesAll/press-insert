import { createContext, useContext } from "react";

export const MOTION_PREFERENCE_STORAGE_KEY = "press_insert_motion_preference";
export const MOTION_OVERRIDE_ATTRIBUTE = "data-motion";
export const FORCED_MOTION_VALUE = "full";

export type MotionPreference = "system" | "full";

export type MotionPreferenceContextValue = {
  preference: MotionPreference;
  forceMotion: boolean;
  setPreference: (preference: MotionPreference) => void;
  toggleForceMotion: () => void;
};

export const MotionPreferenceContext = createContext<MotionPreferenceContextValue | undefined>(
  undefined
);

export const useMotionPreference = () => {
  const context = useContext(MotionPreferenceContext);

  if (!context) {
    throw new Error("useMotionPreference must be used within MotionPreferenceProvider");
  }

  return context;
};
