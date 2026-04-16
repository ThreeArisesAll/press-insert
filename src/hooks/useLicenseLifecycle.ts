/**
 * useLicenseLifecycle Hook
 *
 * Provides license lifecycle state and management functions.
 */

import { useState, useEffect, useCallback, useMemo } from "react";
import { licenseApi } from "../api/license";
import { useAppStore } from "../store";
import type { LicenseInfo } from "../types";

// ============================================================================
// Hook
// ============================================================================

export interface UseLicenseLifecycleReturn {
  licenseInfo: LicenseInfo | null;
  isPremium: boolean;
  isLoading: boolean;
  error: string | null;
  isActivationNeeded: boolean;
  refreshLicense: () => Promise<void>;
  activateLicense: (licenseKey: string) => Promise<{ success: boolean; message: string }>;
  validateLicense: () => Promise<boolean>;
}

export const useLicenseLifecycle = (): UseLicenseLifecycleReturn => {
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  const storeLicense = useAppStore((state) => state.license);
  const isPremium = useAppStore((state) => state.isPremium);
  const refreshLicenseLifecycle = useAppStore((state) => state.refreshLicenseLifecycle);
  const activateStoreLicense = useAppStore((state) => state.activateLicense);

  const licenseInfo = useMemo<LicenseInfo | null>(() => {
    if (!storeLicense) {
      return null;
    }

    return {
      is_active: storeLicense.is_active,
      is_premium: isPremium,
      license_key: storeLicense.license_key,
      machine_code: storeLicense.machine_code ?? "",
      activated_at: storeLicense.activated_at,
      last_validated_at: storeLicense.last_validated_at,
      validation_status: storeLicense.validation_status ?? "inactive",
      instance_id: storeLicense.instance_id,
      deactivated_at: storeLicense.deactivated_at ?? null,
      deactivation_pending_sync: storeLicense.deactivation_pending_sync ?? false,
      deactivation_sync_attempts: storeLicense.deactivation_sync_attempts ?? 0,
      last_deactivation_sync_error: storeLicense.last_deactivation_sync_error ?? null,
    };
  }, [storeLicense, isPremium]);

  const refreshLicense = useCallback(async () => {
    try {
      setIsLoading(true);
      setError(null);
      await refreshLicenseLifecycle();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load license info");
    } finally {
      setIsLoading(false);
    }
  }, [refreshLicenseLifecycle]);

  useEffect(() => {
    const abortController = new AbortController();
    const signal = abortController.signal;

    refreshLicense()
      .then(() => {
        // Success case handled internally by refreshLicense
      })
      .catch((err) => {
        // Error is already handled by refreshLicense's internal try-catch
        // This catch is solely to prevent unhandled promise rejection warnings
        if (!signal.aborted) {
          console.error("[useLicenseLifecycle] Unexpected error in refreshLicense:", err);
        }
      });

    return () => {
      abortController.abort();
    };
  }, [refreshLicense]);

  const activateLicense = useCallback(
    async (licenseKey: string) => {
      try {
        setError(null);
        const result = await activateStoreLicense(licenseKey);
        if (!result.success) {
          setError(result.message);
        }
        return { success: result.success, message: result.message };
      } catch (err) {
        const message = err instanceof Error ? err.message : "Activation failed";
        setError(message);
        return {
          success: false,
          message,
        };
      }
    },
    [activateStoreLicense]
  );

  const validateLicense = useCallback(async () => {
    try {
      const result = await licenseApi.validateLicense();
      return result.valid;
    } catch (err) {
      return false;
    }
  }, []);

  return {
    licenseInfo,
    isPremium,
    isLoading,
    error,
    isActivationNeeded: !isLoading && !licenseInfo?.is_active,
    refreshLicense,
    activateLicense,
    validateLicense,
  };
};

export default useLicenseLifecycle;
