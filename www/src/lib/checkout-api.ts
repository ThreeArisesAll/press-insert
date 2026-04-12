const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL;
const SUPABASE_ANON_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY;

function getApiBaseUrl(): string {
  if (!SUPABASE_URL) {
    throw new Error('VITE_SUPABASE_URL is not configured');
  }
  return `${SUPABASE_URL}/functions/v1`;
}

function buildHeaders(): HeadersInit {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };

  if (SUPABASE_ANON_KEY) {
    headers.apikey = SUPABASE_ANON_KEY;
    headers.Authorization = `Bearer ${SUPABASE_ANON_KEY}`;
  }

  return headers;
}

export interface CreateCheckoutSessionRequest {
  email?: string;
}

export interface CreateCheckoutSessionResponse {
  success: boolean;
  checkoutUrl?: string;
  error?: string;
}

export interface ClaimLicenseResponse {
  success: boolean;
  pending?: boolean;
  error?: string;
  license?: {
    licenseKey: string;
    email?: string | null;
    status?: string;
    seats?: number;
  };
}

export async function createCheckoutSession(
  request: CreateCheckoutSessionRequest = {},
): Promise<CreateCheckoutSessionResponse> {
  try {
    const response = await fetch(`${getApiBaseUrl()}/create-checkout`, {
      method: 'POST',
      headers: buildHeaders(),
      body: JSON.stringify(request),
    });

    const data = await response.json();
    if (!response.ok) {
      return {
        success: false,
        error: data?.error ?? 'Failed to create checkout session',
      };
    }

    return {
      success: true,
      checkoutUrl: data.checkoutUrl,
    };
  } catch (error) {
    console.error('[createCheckoutSession] request failed', error);
    return {
      success: false,
      error: 'Network error while creating checkout session',
    };
  }
}

export async function claimLicenseByToken(claimToken: string): Promise<ClaimLicenseResponse> {
  try {
    const response = await fetch(`${getApiBaseUrl()}/claim-license`, {
      method: 'POST',
      headers: buildHeaders(),
      body: JSON.stringify({ claimToken }),
    });

    const data = await response.json();

    if (response.status === 202) {
      return {
        success: false,
        pending: true,
        error: data?.error ?? 'License provisioning is in progress',
      };
    }

    if (!response.ok) {
      return {
        success: false,
        error: data?.error ?? 'Failed to claim license',
      };
    }

    return {
      success: true,
      license: data.license,
    };
  } catch (error) {
    console.error('[claimLicenseByToken] request failed', error);
    return {
      success: false,
      error: 'Network error while claiming license',
    };
  }
}
