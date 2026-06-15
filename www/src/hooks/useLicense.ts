import { useState, useCallback, useEffect } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import {
  verifyLicense,
  activateLicense,
  deactivateLicense,
  getLicense,
  generateDeviceInfo,
  generateDeviceLabel,
  type VerifyLicenseRequest,
  type ActivateLicenseRequest,
  type DeactivateLicenseRequest,
  type GetLicenseParams,
} from "@/lib/license-api";

// License state interface
export interface LicenseState {
  isValid: boolean;
  isActivated: boolean;
  licenseKey?: string;
  instanceId?: string;
  error?: string;
  license?: { id: string; email: string; seats: number; activations: number; expires_at?: string };
}

// Local storage key names
const STORAGE_KEYS = { LICENSE_KEY: "press_insert_license_key", INSTANCE_ID: "press_insert_instance_id" } as const;

/**
 * License management Hook
 * Provides license verification, activation, deactivation, and other functionality
 */
export function useLicense() {
  const [licenseState, setLicenseState] = useState<LicenseState>(() => {
    // Restore state from local storage
    // SECURITY: licenseKey uses sessionStorage (non-persistent),
    // to avoid cross-session leakage. instanceId is not sensitive, uses localStorage.
    const savedLicenseKey = sessionStorage.getItem(STORAGE_KEYS.LICENSE_KEY);
    const savedInstanceId = localStorage.getItem(STORAGE_KEYS.INSTANCE_ID);

    return {
      isValid: false,
      isActivated: false,
      licenseKey: savedLicenseKey || undefined,
      instanceId: savedInstanceId || undefined,
    };
  });

  // Verify license Mutation
  const verifyMutation = useMutation({
    mutationFn: async (request: VerifyLicenseRequest) => {
      const result = await verifyLicense(request);
      if (!result.valid) {
        throw new Error(result.error || "License verification failed");
      }
      return result;
    },
    onSuccess: (data, variables) => {
      // SECURITY: Use sessionStorage to avoid cross-session persistence
      sessionStorage.setItem(STORAGE_KEYS.LICENSE_KEY, variables.licenseKey);

      setLicenseState((prev) => ({
        ...prev,
        isValid: true,
        licenseKey: variables.licenseKey,
        error: undefined,
        license: data.license,
      }));
    },
    onError: (error: Error) => {
      setLicenseState((prev) => ({ ...prev, isValid: false, error: error.message }));
    },
  });

  // Activate license Mutation
  const activateMutation = useMutation({
    mutationFn: async (request: ActivateLicenseRequest) => {
      const result = await activateLicense(request);
      if (!result.success) {
        throw new Error(result.error || "License activation failed");
      }
      return result;
    },
    onSuccess: (data, variables) => {
      // SECURITY: licenseKey uses sessionStorage to avoid cross-session persistence
      sessionStorage.setItem(STORAGE_KEYS.LICENSE_KEY, variables.licenseKey);
      if (data.instanceId) {
        localStorage.setItem(STORAGE_KEYS.INSTANCE_ID, data.instanceId);
      }

      setLicenseState((prev) => ({
        ...prev,
        isValid: true,
        isActivated: true,
        licenseKey: variables.licenseKey,
        instanceId: data.instanceId,
        error: undefined,
        license: data.license,
      }));
    },
    onError: (error: Error) => {
      setLicenseState((prev) => ({ ...prev, error: error.message }));
    },
  });

  // Deactivate license Mutation
  const deactivateMutation = useMutation({
    mutationFn: async (request: DeactivateLicenseRequest) => {
      const result = await deactivateLicense(request);
      if (!result.success) {
        throw new Error(result.error || "License deactivation failed");
      }
      return result;
    },
    onSuccess: () => {
      // Clear storage (licenseKey in sessionStorage, instanceId in localStorage)
      sessionStorage.removeItem(STORAGE_KEYS.LICENSE_KEY);
      localStorage.removeItem(STORAGE_KEYS.INSTANCE_ID);

      setLicenseState({ isValid: false, isActivated: false, error: undefined });
    },
    onError: (error: Error) => {
      setLicenseState((prev) => ({ ...prev, error: error.message }));
    },
  });

  // Verify license function
  const verify = useCallback(
    (licenseKey: string, instanceId?: string) => {
      verifyMutation.mutate({ licenseKey, instanceId });
    },
    [verifyMutation],
  );

  // Activate license function
  const activate = useCallback(
    (deviceLabel?: string) => {
      if (!licenseState.licenseKey) {
        throw new Error("No license key available for activation");
      }

      const deviceInfo = generateDeviceInfo();
      const label = deviceLabel || generateDeviceLabel();

      activateMutation.mutate({ licenseKey: licenseState.licenseKey, deviceLabel: label, deviceInfo });
    },
    [activateMutation, licenseState.licenseKey],
  );

  // Deactivate license function
  const deactivate = useCallback(() => {
    if (licenseState.licenseKey && licenseState.instanceId) {
      deactivateMutation.mutate({ licenseKey: licenseState.licenseKey, instanceId: licenseState.instanceId });
    }
  }, [deactivateMutation, licenseState.licenseKey, licenseState.instanceId]);

  // Clear license state
  const clearLicense = useCallback(() => {
    sessionStorage.removeItem(STORAGE_KEYS.LICENSE_KEY);
    localStorage.removeItem(STORAGE_KEYS.INSTANCE_ID);
    setLicenseState({ isValid: false, isActivated: false });
  }, []);

  // Auto verify saved license
  const autoVerify = useCallback(() => {
    if (licenseState.licenseKey && licenseState.instanceId) {
      verify(licenseState.licenseKey, licenseState.instanceId);
    }
  }, [verify, licenseState.licenseKey, licenseState.instanceId]);

  return {
    // State
    licenseState,
    isLoading: verifyMutation.isPending || activateMutation.isPending || deactivateMutation.isPending,
    error: licenseState.error,

    // Action functions
    verify,
    activate,
    deactivate,
    clearLicense,
    autoVerify,

    // Mutation states
    isVerifying: verifyMutation.isPending,
    isActivating: activateMutation.isPending,
    isDeactivating: deactivateMutation.isPending,
  };
}

// Options for get license
export interface GetLicenseOptions {
  /** Whether to enable initial wait logic (for payment success page) */
  enableInitialWait?: boolean;
  /** Initial wait time in milliseconds, default 10 seconds */
  initialWaitTime?: number;
  /** Retry interval during initial wait in milliseconds, default 1 second */
  initialRetryInterval?: number;
  /** Maximum retry count, default 8 */
  maxRetries?: number;
}

/**
 * Mask license key, keeping only the last 4 characters visible
 * This is a temporary client-side measure before server-side fix, to reduce exposure of full key in get-license response
 */
function maskLicenseKey(key: string): string {
  if (key.length <= 4) return key;
  const last4 = key.slice(-4);
  return `XXXX-XXXX-${last4}`;
}

/**
 * Get license information Hook
 * Used for payment success page and other scenarios
 *
 * SECURITY NOTE: The licenseKey returned by this endpoint should be masked on the server side.
 * Currently the client masks the received full key as a temporary measure.
 */
export function useGetLicense(params: GetLicenseParams, enabled = true, options: GetLicenseOptions = {}) {
  const {
    enableInitialWait = false,
    initialWaitTime = 10000, // 10 seconds
    initialRetryInterval = 1000, // 1 second
    maxRetries = 8,
  } = options;

  // Calculate retry count during initial wait period
  const initialRetryCount = enableInitialWait ? Math.floor(initialWaitTime / initialRetryInterval) : 0;

  return useQuery({
    queryKey: ["license", params, options],
    queryFn: async () => {
      console.log("Fetching license with params:", params);
      const result = await getLicense(params);
      if (!result.success) {
        console.error("License fetch failed:", result.error);
        throw new Error(result.error || "Failed to get license");
      }
      console.log("License fetched successfully:", result.license?.id);
      // SECURITY: Mask licenseKey as temporary measure (server should return masked key)
      if (result.license?.licenseKey) {
        result.license.licenseKey = maskLicenseKey(result.license.licenseKey);
      }
      return result.license!;
    },
    enabled: enabled && (!!params.transactionId || !!params.checkoutId),
    retry: (failureCount, error) => {
      console.log(`License fetch attempt ${failureCount + 1} failed:`, error.message);

      // Total max retries = initial wait period retries + progressive delay retries
      const totalMaxRetries = initialRetryCount + maxRetries;

      if (failureCount < totalMaxRetries) {
        return true;
      }
      return false;
    },
    retryDelay: (attemptIndex) => {
      // If initial wait logic is enabled
      if (enableInitialWait && attemptIndex < initialRetryCount) {
        // Initial wait period: use fixed short interval for retry
        console.log(
          `Initial wait period: retry ${attemptIndex + 1}/${initialRetryCount} after ${initialRetryInterval}ms`,
        );
        return initialRetryInterval;
      }

      // Progressive delay period: use original progressive delay strategy
      const delayIndex = Math.max(0, enableInitialWait ? attemptIndex - initialRetryCount : attemptIndex);

      const delays = [1000, 2000, 3000, 5000, 8000, 10000, 15000, 20000];
      const delay = delays[delayIndex] || 20000;

      console.log(`Progressive delay period: retry ${attemptIndex + 1} after ${delay}ms`);
      return delay;
    },
    // Set longer stale time to avoid unnecessary refetch
    staleTime: 5 * 60 * 1000, // 5 minutes
    // Set cache time
    gcTime: 10 * 60 * 1000, // 10 minutes
  });
}

/**
 * License verification status Hook
 * Used to check current license status
 */
export function useLicenseStatus() {
  const { licenseState, autoVerify, isLoading } = useLicense();

  // Auto verify on component mount
  useEffect(() => {
    autoVerify();
  }, [autoVerify]);

  return {
    isValid: licenseState.isValid,
    isActivated: licenseState.isActivated,
    hasLicense: !!licenseState.licenseKey,
    license: licenseState.license,
    isLoading,
    error: licenseState.error,
  };
}
