import { useQuery } from '@tanstack/react-query';
import { claimLicenseByToken } from '@/lib/checkout-api';

export interface UseClaimLicenseOptions {
  maxRetries?: number;
  pendingRetryDelayMs?: number;
  errorRetryDelayMs?: number;
}

class PendingLicenseError extends Error {
  constructor(message = 'License provisioning is in progress') {
    super(message);
    this.name = 'PendingLicenseError';
  }
}

export function useClaimLicense(
  claimToken: string | null,
  enabled = true,
  options: UseClaimLicenseOptions = {},
) {
  const {
    maxRetries = 15,
    pendingRetryDelayMs = 1000,
    errorRetryDelayMs = 2500,
  } = options;

  return useQuery({
    queryKey: ['claim-license', claimToken],
    enabled: enabled && Boolean(claimToken),
    queryFn: async () => {
      if (!claimToken) {
        throw new Error('Missing claim token');
      }

      const result = await claimLicenseByToken(claimToken);
      if (result.pending) {
        throw new PendingLicenseError(result.error);
      }

      if (!result.success || !result.license?.licenseKey) {
        throw new Error(result.error ?? 'Failed to claim license');
      }

      return result.license;
    },
    retry: (failureCount, error) => {
      if (error instanceof PendingLicenseError) {
        return failureCount < maxRetries;
      }
      return failureCount < 2;
    },
    retryDelay: (_attemptIndex, error) => {
      return error instanceof PendingLicenseError
        ? pendingRetryDelayMs
        : errorRetryDelayMs;
    },
    staleTime: 5 * 60 * 1000,
    gcTime: 10 * 60 * 1000,
  });
}
