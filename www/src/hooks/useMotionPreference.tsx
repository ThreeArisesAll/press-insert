import { useEffect, useMemo, useState, type ReactNode } from "react";
import {
  FORCED_MOTION_VALUE,
  MOTION_OVERRIDE_ATTRIBUTE,
  MOTION_PREFERENCE_STORAGE_KEY,
  MotionPreference,
  MotionPreferenceContext,
} from "./motionPreference";

const getStoredPreference = (): MotionPreference => {
  if (typeof window === "undefined") {
    return "system";
  }

  return window.localStorage.getItem(MOTION_PREFERENCE_STORAGE_KEY) === FORCED_MOTION_VALUE
    ? "full"
    : "system";
};

const applyMotionPreference = (preference: MotionPreference) => {
  if (typeof document === "undefined") {
    return;
  }

  if (preference === "full") {
    document.documentElement.setAttribute(MOTION_OVERRIDE_ATTRIBUTE, FORCED_MOTION_VALUE);
    return;
  }

  document.documentElement.removeAttribute(MOTION_OVERRIDE_ATTRIBUTE);
};

export const MotionPreferenceProvider = ({ children }: { children: ReactNode }) => {
  const [preference, setPreference] = useState<MotionPreference>(() => getStoredPreference());

  useEffect(() => {
    applyMotionPreference(preference);

    if (typeof window === "undefined") {
      return;
    }

    if (preference === "full") {
      window.localStorage.setItem(MOTION_PREFERENCE_STORAGE_KEY, FORCED_MOTION_VALUE);
      return;
    }

    window.localStorage.removeItem(MOTION_PREFERENCE_STORAGE_KEY);
  }, [preference]);

  const value = useMemo(
    () => ({
      preference,
      forceMotion: preference === "full",
      setPreference,
      toggleForceMotion: () =>
        setPreference((previous) => (previous === "full" ? "system" : "full")),
    }),
    [preference]
  );

  return (
    <MotionPreferenceContext.Provider value={value}>{children}</MotionPreferenceContext.Provider>
  );
};
