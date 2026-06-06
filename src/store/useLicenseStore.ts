/**
 * License state slice.
 *
 * Owns the local license snapshot and the derived isPro flag. License and
 * isPro are persisted so a returning user keeps their premium status.
 */

import { create } from "zustand";
import { persist } from "zustand/middleware";
import { validateLicense, getLicenseInfo, activateLicense } from "../api/tauri";
import type { ActivationResult, License, LicenseInfo } from "../types";

function mapLicenseInfoToStoreLicense(info: LicenseInfo): License {
  return {
    id: 1,
    license_key: info.license_key,
    machine_code: info.machine_code,
    instance_id: info.instance_id,
    activated_at: info.activated_at,
    last_validated_at: info.last_validated_at,
    validation_status: info.validation_status,
    deactivated_at: info.deactivated_at ?? null,
    deactivation_pending_sync: info.deactivation_pending_sync ?? false,
    deactivation_sync_attempts: info.deactivation_sync_attempts ?? 0,
    last_deactivation_sync_error: info.last_deactivation_sync_error ?? null,
    is_active: info.is_active,
  };
}

function normalizeError(error: unknown, fallbackMessage: string): Error {
  if (error instanceof Error) {
    return error;
  }
  if (typeof error === "string" && error.trim()) {
    return new Error(error);
  }
  return new Error(fallbackMessage);
}

export interface LicenseStoreState {
  license: License | null;
  isPro: boolean;

  setLicense: (license: License | null) => void;
  setIsPro: (isPro: boolean) => void;
  refreshLicenseLifecycle: () => Promise<void>;
  activateLicense: (licenseKey: string) => Promise<ActivationResult>;
}

export const useLicenseStore = create<LicenseStoreState>()(
  persist(
    (set, get) => ({
      license: null,
      isPro: false,

      setLicense: (license) => set({ license }),
      setIsPro: (isPro) => set({ isPro }),

      refreshLicenseLifecycle: async () => {
        try {
          await validateLicense();
        } catch (error) {
          console.warn("[useLicenseStore] Failed to validate license during refresh:", error);
        }

        try {
          const info = await getLicenseInfo();
          set({ license: mapLicenseInfoToStoreLicense(info), isPro: info.is_premium });
        } catch (error) {
          const normalizedError = normalizeError(error, "Failed to refresh license info");
          console.error("[useLicenseStore] Failed to refresh license info:", error);
          set({ license: null, isPro: false });
          throw normalizedError;
        }
      },

      activateLicense: async (licenseKey: string) => {
        try {
          const result = await activateLicense(licenseKey);
          try {
            await get().refreshLicenseLifecycle();
          } catch (refreshError) {
            console.error("[useLicenseStore] Failed to refresh license after activation:", refreshError);
          }
          return result;
        } catch (error) {
          console.error("[useLicenseStore] Failed to activate license:", error);
          throw error;
        }
      },
    }),
    { name: "press-insert-license-storage", partialize: (state) => ({ license: state.license, isPro: state.isPro }) },
  ),
);

export const useLicense = () => useLicenseStore((state) => state.license);
export const useIsPro = () => useLicenseStore((state) => state.isPro);

export const useLicenseActions = () =>
  useLicenseStore((state) => ({
    setLicense: state.setLicense,
    setIsPro: state.setIsPro,
    refreshLicenseLifecycle: state.refreshLicenseLifecycle,
    activateLicense: state.activateLicense,
  }));
