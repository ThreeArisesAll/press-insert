// 许可证 API 客户端
// 与 Supabase Edge Functions 交互

const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL;
const SUPABASE_ANON_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY;

if (!SUPABASE_URL || !SUPABASE_ANON_KEY) {
  throw new Error("Supabase URL and Anon Key must be configured in Vite environment variables.");
}

// API 基础 URL
const API_BASE_URL = `${SUPABASE_URL}/functions/v1`;

// 通用请求配置
const getRequestConfig = (options: RequestInit = {}): RequestInit => ({
  ...options,
  headers: { "Content-Type": "application/json", Authorization: `Bearer ${SUPABASE_ANON_KEY}`, ...options.headers },
});

// 设备信息接口
export interface DeviceInfo {
  userAgent: string;
  platform: string;
  language: string;
  timestamp: string;
  screen?: { width: number; height: number; colorDepth: number };
  timezone?: string;
}

// 许可证元数据接口
export interface LicenseMetadata {
  [key: string]: string | number | boolean | null | undefined;
}

// 许可证验证请求接口
export interface VerifyLicenseRequest {
  licenseKey: string;
  instanceId?: string;
}

// 许可证验证响应接口
export interface VerifyLicenseResponse {
  valid: boolean;
  error?: string;
  license?: { id: string; email: string; seats: number; activations: number; expires_at?: string };
}

// 许可证激活请求接口
export interface ActivateLicenseRequest {
  licenseKey: string;
  deviceLabel?: string;
  deviceInfo?: DeviceInfo;
}

// 许可证激活响应接口
export interface ActivateLicenseResponse {
  success: boolean;
  error?: string;
  instanceId?: string;
  activationId?: string;
  message?: string;
  license?: { id: string; email: string; seats: number; activations: number; expires_at?: string };
}

// 许可证撤销请求接口
export interface DeactivateLicenseRequest {
  licenseKey: string;
  instanceId: string;
}

// 许可证撤销响应接口
export interface DeactivateLicenseResponse {
  success: boolean;
  error?: string;
  message?: string;
  deactivatedDevice?: string;
}

// 获取许可证请求参数
export interface GetLicenseParams {
  transactionId?: string;
  checkoutId?: string;
}

// 获取许可证响应接口
// SECURITY NOTE: `licenseKey` 应在 Edge Function 服务端掩码（仅显示最后 4 位），
// 而非返回完整密钥。当前 Edge Function 实现不在此仓库中，
// 服务端修复前，客户端在 useGetLicense 中会对完整 key 做掩码处理。
// 服务端应实施的修复：
//   1. get-license 端点返回掩码后的 licenseKey
//   2. 增加 claim token 或 HMAC 签名验证
//   3. 将 Edge Function 代码纳入版本控制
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
 * 验证许可证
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
 * 激活许可证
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
 * 撤销许可证激活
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
 * 获取许可证信息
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
 * 生成设备信息
 */
export function generateDeviceInfo(): DeviceInfo {
  // 从 userAgent 中提取平台信息，避免使用已弃用的 navigator.platform
  const userAgent = navigator.userAgent || "";
  let platform = "Unknown Platform";

  // 先检测移动端，避免被桌面端关键字误判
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

  // 添加屏幕信息（如果可用）
  if (typeof screen !== "undefined") {
    deviceInfo.screen = { width: screen.width, height: screen.height, colorDepth: screen.colorDepth };
  }

  // 添加时区信息
  try {
    deviceInfo.timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  } catch (error) {
    // 忽略时区检测错误
  }

  return deviceInfo;
}

/**
 * 生成设备标签
 */
export function generateDeviceLabel(): string {
  const userAgent = navigator.userAgent || "";

  // 尝试检测操作系统
  let os = "Unknown OS";
  // 先检测移动端，避免被桌面端关键字误判
  if (userAgent.includes("iPhone") || userAgent.includes("iPad") || userAgent.includes("iPod")) {
    os = "iOS";
  } else if (userAgent.includes("Android")) {
    os = "Android";
  } else if (userAgent.includes("Windows")) {
    os = "Windows";
  } else if (userAgent.includes("Mac")) {
    os = "macOS";
  }

  // 尝试检测浏览器
  let browser = "Unknown Browser";
  // Edge UA 通常也包含 Chrome 关键字，需优先识别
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
