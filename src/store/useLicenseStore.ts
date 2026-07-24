/**
 * License state slice.
 *
 * Owns the local license snapshot and the derived isPro flag. License and
 * isPro are persisted so a returning user keeps their premium status.
 */

import { create } from "zustand";
import { persist } from "zustand/middleware";
import { validateLicense, getLicenseInfo, activateLicense, devTogglePremium, checkStorekitEntitlement } from "../api";
import type { ActivationResult, License, LicenseInfo } from "../types";
import { detectOS } from "../lib/detectOS";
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
    is_premium: info.is_premium,
  };
}

function normalizeError(error: unknown, fallbackMessage: string): Error {
  if (error instanceof Error) {
    return new Error(error.message || fallbackMessage);
  }
  if (typeof error === "string") {
    return new Error(error || fallbackMessage);
  }
  return new Error(fallbackMessage);
}

export interface LicenseStoreState {
  license: License | null;

  refreshLicenseLifecycle: () => Promise<void>;
  activateLicense: (licenseKey: string) => Promise<ActivationResult>;
  devTogglePremium: (enabled: boolean) => Promise<void>;
}

export const useLicenseStore = create<LicenseStoreState>()(
  persist(
    (set, get) => ({
      license: null,

      refreshLicenseLifecycle: async () => {
        // macOS: refresh StoreKit entitlement cache before validation.
        if (detectOS() === "mac") {
          try {
            await checkStorekitEntitlement();
          } catch (error) {
            console.warn("[useLicenseStore] StoreKit entitlement check failed:", error);
          }
        }

        try {
          await validateLicense();
        } catch (error) {
          console.warn("[useLicenseStore] Failed to validate license during refresh:", error);
        }

        try {
          const info = await getLicenseInfo();
          set({ license: mapLicenseInfoToStoreLicense(info) });
        } catch (error) {
          const normalizedError = normalizeError(error, "Failed to refresh license info");
          console.error("[useLicenseStore] Failed to refresh license info:", error);
          set({ license: null });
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

      devTogglePremium: async (enabled: boolean) => {
        try {
          await devTogglePremium(enabled);
          // Don't call refreshLicenseLifecycle — on macOS it invokes
          // check_storekit_entitlement_command which overwrites is_active based
          // on StoreKit entitlement, defeating the dev toggle. Just read back
          // the license info that the command just set.
          const info = await getLicenseInfo();
          set({ license: mapLicenseInfoToStoreLicense(info) });
        } catch (error) {
          // Non-Tauri dev environment (e.g. `npm run dev` without Tauri backend):
          // toggle the persisted store flag directly so the UI reflects the change.
          console.warn("[useLicenseStore] devTogglePremium backend call failed, toggling local store:", error);
          const current = get().license;
          const now = Math.floor(Date.now() / 1000);
          if (current) {
            set({ license: { ...current, is_premium: enabled, is_active: enabled } });
          } else {
            set({
              license: {
                id: 1,
                license_key: enabled ? "super-license" : null,
                machine_code: "dev",
                instance_id: enabled ? "dev-super-license" : null,
                activated_at: enabled ? now : null,
                last_validated_at: enabled ? now : null,
                validation_status: enabled ? "active" : "inactive",
                deactivated_at: null,
                deactivation_pending_sync: false,
                deactivation_sync_attempts: 0,
                last_deactivation_sync_error: null,
                is_active: enabled,
                is_premium: enabled,
              },
            });
          }
        }
      },
    }),
    { name: "press-insert-license-storage", partialize: (state) => ({ license: state.license }) },
  ),
);

export const useIsPro = () => useLicenseStore((state) => state.license?.is_premium ?? false);
