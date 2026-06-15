// License API client
// Interacts with Supabase Edge Functions

const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL;
const SUPABASE_ANON_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY;

if (!SUPABASE_URL || !SUPABASE_ANON_KEY) {
  throw new Error("Supabase URL and Anon Key must be configured in Vite environment variables.");
}

// API base URL
const API_BASE_URL = `${SUPABASE_URL}/functions/v1`;

// Common request configuration
const getRequestConfig = (options: RequestInit = {}): RequestInit => ({
  ...options,
  headers: { "Content-Type": "application/json", Authorization: `Bearer ${SUPABASE_ANON_KEY}`, ...options.headers },
});

// Device info interface
export interface DeviceInfo {
  userAgent: string;
  platform: string;
  language: string;
  timestamp: string;
  screen?: { width: number; height: number; colorDepth: number };
  timezone?: string;
}

// License metadata interface
export interface LicenseMetadata {
  [key: string]: string | number | boolean | null | undefined;
}

// License verification request interface
export interface VerifyLicenseRequest {
  licenseKey: string;
  instanceId?: string;
}

// License verification response interface
export interface VerifyLicenseResponse {
  valid: boolean;
  error?: string;
  license?: { id: string; email: string; seats: number; activations: number; expires_at?: string };
}

// License activation request interface
export interface ActivateLicenseRequest {
  licenseKey: string;
  deviceLabel?: string;
  deviceInfo?: DeviceInfo;
}

// License activation response interface
export interface ActivateLicenseResponse {
  success: boolean;
  error?: string;
  instanceId?: string;
  activationId?: string;
  message?: string;
  license?: { id: string; email: string; seats: number; activations: number; expires_at?: string };
}

// License deactivation request interface
export interface DeactivateLicenseRequest {
  licenseKey: string;
  instanceId: string;
}

// License deactivation response interface
export interface DeactivateLicenseResponse {
  success: boolean;
  error?: string;
  message?: string;
  deactivatedDevice?: string;
}

// Get license request parameters
export interface GetLicenseParams {
  transactionId?: string;
  checkoutId?: string;
}

// Get license response interface
// SECURITY NOTE: `licenseKey` should be masked on the Edge Function server side (show last 4 digits only),
// not returned as the full key. The current Edge Function implementation is not in this repository.
// Until the server-side fix is applied, the client-side useGetLicense masks the full key.
// Server-side fixes to implement:
//   1. get-license endpoint returns masked licenseKey
//   2. Add claim token or HMAC signature verification
//   3. Include Edge Function code in version control
export interface GetLicenseResponse {
  success: boolean;
  error?: string;
  license?: {
    id: string;
    licenseKey: string;
    email: string;
    createdAt: string;
    status: string;
    seats: number;
    expiresAt?: string;
    activations: Array<{
      id: string;
      instance_id: string;
      activation_label: string;
      created_at: string;
      status: string;
    }>;
    activationCount: number;
    metadata: LicenseMetadata;
  };
}

/**
 * Verify license
 */
export async function verifyLicense(request: VerifyLicenseRequest): Promise<VerifyLicenseResponse> {
  try {
    const response = await fetch(`${API_BASE_URL}/verify-license`, {
      method: "POST",
      ...getRequestConfig(),
      body: JSON.stringify(request),
    });

    const data = await response.json();

    if (!response.ok) {
      return { valid: false, error: data.error || "Verification failed" };
    }

    return data;
  } catch (error) {
    console.error("License verification error:", error);
    return { valid: false, error: "Network error during verification" };
  }
}

/**
 * Activate license
 */
export async function activateLicense(request: ActivateLicenseRequest): Promise<ActivateLicenseResponse> {
  try {
    const response = await fetch(`${API_BASE_URL}/activate-license`, {
      method: "POST",
      ...getRequestConfig(),
      body: JSON.stringify(request),
    });

    const data = await response.json();

    if (!response.ok) {
      return { success: false, error: data.error || "Activation failed" };
    }

    return data;
  } catch (error) {
    console.error("License activation error:", error);
    return { success: false, error: "Network error during activation" };
  }
}

/**
 * Deactivate license
 */
export async function deactivateLicense(request: DeactivateLicenseRequest): Promise<DeactivateLicenseResponse> {
  try {
    const response = await fetch(`${API_BASE_URL}/deactivate-license`, {
      method: "POST",
      ...getRequestConfig(),
      body: JSON.stringify(request),
    });

    const data = await response.json();

    if (!response.ok) {
      return { success: false, error: data.error || "Deactivation failed" };
    }

    return data;
  } catch (error) {
    console.error("License deactivation error:", error);
    return { success: false, error: "Network error during deactivation" };
  }
}

/**
 * Get license information
 */
export async function getLicense(params: GetLicenseParams): Promise<GetLicenseResponse> {
  try {
    const searchParams = new URLSearchParams();
    if (params.transactionId) {
      searchParams.append("transaction_id", params.transactionId);
    }
    if (params.checkoutId) {
      searchParams.append("checkout_id", params.checkoutId);
    }

    const response = await fetch(`${API_BASE_URL}/get-license?${searchParams.toString()}`, {
      method: "GET",
      ...getRequestConfig(),
    });

    const data = await response.json();

    if (!response.ok) {
      return { success: false, error: data.error || "Failed to get license" };
    }

    return data;
  } catch (error) {
    console.error("Get license error:", error);
    return { success: false, error: "Network error while fetching license" };
  }
}

/**
 * Generate device information
 */
export function generateDeviceInfo(): DeviceInfo {
  // Extract platform info from userAgent, avoid deprecated navigator.platform
  const userAgent = navigator.userAgent || "";
  let platform = "Unknown Platform";

  // Detect mobile first to avoid desktop keyword misdetection
  if (userAgent.includes("iPhone") || userAgent.includes("iPad") || userAgent.includes("iPod")) {
    platform = "iOS";
  } else if (userAgent.includes("Android")) {
    platform = "Android";
  } else if (userAgent.includes("Windows")) {
    platform = "Win32";
  } else if (userAgent.includes("Mac")) {
    platform = "MacIntel";
  }

  const deviceInfo: DeviceInfo = {
    userAgent: userAgent,
    platform: platform,
    language: navigator.language,
    timestamp: new Date().toISOString(),
  };

  // Add screen info if available
  if (typeof screen !== "undefined") {
    deviceInfo.screen = { width: screen.width, height: screen.height, colorDepth: screen.colorDepth };
  }

  // Add timezone info
  try {
    deviceInfo.timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  } catch (error) {
    // Ignore timezone detection errors
  }

  return deviceInfo;
}

/**
 * Generate device label
 */
export function generateDeviceLabel(): string {
  const userAgent = navigator.userAgent || "";

  // Try to detect operating system
  let os = "Unknown OS";
  // Detect mobile first to avoid desktop keyword misdetection
  if (userAgent.includes("iPhone") || userAgent.includes("iPad") || userAgent.includes("iPod")) {
    os = "iOS";
  } else if (userAgent.includes("Android")) {
    os = "Android";
  } else if (userAgent.includes("Windows")) {
    os = "Windows";
  } else if (userAgent.includes("Mac")) {
    os = "macOS";
  }

  // Try to detect browser
  let browser = "Unknown Browser";
  // Edge UA usually also contains Chrome keyword, detect Edge first
  if (userAgent.includes("Edg/") || userAgent.includes("Edge")) {
    browser = "Edge";
  } else if (userAgent.includes("Chrome")) {
    browser = "Chrome";
  } else if (userAgent.includes("Firefox")) {
    browser = "Firefox";
  } else if (userAgent.includes("Safari")) {
    browser = "Safari";
  }

  return `${os} - ${browser}`;
}
