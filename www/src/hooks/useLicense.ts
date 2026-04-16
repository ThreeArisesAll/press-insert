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

// 许可证状态接口
export interface LicenseState {
  isValid: boolean;
  isActivated: boolean;
  licenseKey?: string;
  instanceId?: string;
  error?: string;
  license?: {
    id: string;
    email: string;
    seats: number;
    activations: number;
    expires_at?: string;
  };
}

// 本地存储键名
const STORAGE_KEYS = {
  LICENSE_KEY: "press_insert_license_key",
  INSTANCE_ID: "press_insert_instance_id",
} as const;

/**
 * 许可证管理 Hook
 * 提供许可证验证、激活、撤销等功能
 */
export function useLicense() {
  const [licenseState, setLicenseState] = useState<LicenseState>(() => {
    // 从本地存储恢复状态
    const savedLicenseKey = localStorage.getItem(STORAGE_KEYS.LICENSE_KEY);
    const savedInstanceId = localStorage.getItem(STORAGE_KEYS.INSTANCE_ID);

    return {
      isValid: false,
      isActivated: false,
      licenseKey: savedLicenseKey || undefined,
      instanceId: savedInstanceId || undefined,
    };
  });

  // 验证许可证 Mutation
  const verifyMutation = useMutation({
    mutationFn: async (request: VerifyLicenseRequest) => {
      const result = await verifyLicense(request);
      if (!result.valid) {
        throw new Error(result.error || "License verification failed");
      }
      return result;
    },
    onSuccess: (data, variables) => {
      // 保存许可证密钥到本地存储
      localStorage.setItem(STORAGE_KEYS.LICENSE_KEY, variables.licenseKey);

      setLicenseState((prev) => ({
        ...prev,
        isValid: true,
        licenseKey: variables.licenseKey,
        error: undefined,
        license: data.license,
      }));
    },
    onError: (error: Error) => {
      setLicenseState((prev) => ({
        ...prev,
        isValid: false,
        error: error.message,
      }));
    },
  });

  // 激活许可证 Mutation
  const activateMutation = useMutation({
    mutationFn: async (request: ActivateLicenseRequest) => {
      const result = await activateLicense(request);
      if (!result.success) {
        throw new Error(result.error || "License activation failed");
      }
      return result;
    },
    onSuccess: (data, variables) => {
      // 保存到本地存储
      localStorage.setItem(STORAGE_KEYS.LICENSE_KEY, variables.licenseKey);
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
      setLicenseState((prev) => ({
        ...prev,
        error: error.message,
      }));
    },
  });

  // 撤销许可证 Mutation
  const deactivateMutation = useMutation({
    mutationFn: async (request: DeactivateLicenseRequest) => {
      const result = await deactivateLicense(request);
      if (!result.success) {
        throw new Error(result.error || "License deactivation failed");
      }
      return result;
    },
    onSuccess: () => {
      // 清除本地存储
      localStorage.removeItem(STORAGE_KEYS.LICENSE_KEY);
      localStorage.removeItem(STORAGE_KEYS.INSTANCE_ID);

      setLicenseState({
        isValid: false,
        isActivated: false,
        error: undefined,
      });
    },
    onError: (error: Error) => {
      setLicenseState((prev) => ({
        ...prev,
        error: error.message,
      }));
    },
  });

  // 验证许可证函数
  const verify = useCallback(
    (licenseKey: string, instanceId?: string) => {
      verifyMutation.mutate({ licenseKey, instanceId });
    },
    [verifyMutation]
  );

  // 激活许可证函数
  const activate = useCallback(
    (deviceLabel?: string) => {
      if (!licenseState.licenseKey) {
        throw new Error("No license key available for activation");
      }

      const deviceInfo = generateDeviceInfo();
      const label = deviceLabel || generateDeviceLabel();

      activateMutation.mutate({
        licenseKey: licenseState.licenseKey,
        deviceLabel: label,
        deviceInfo,
      });
    },
    [activateMutation, licenseState.licenseKey]
  );

  // 撤销许可证函数
  const deactivate = useCallback(() => {
    if (licenseState.licenseKey && licenseState.instanceId) {
      deactivateMutation.mutate({
        licenseKey: licenseState.licenseKey,
        instanceId: licenseState.instanceId,
      });
    }
  }, [deactivateMutation, licenseState.licenseKey, licenseState.instanceId]);

  // 清除许可证状态
  const clearLicense = useCallback(() => {
    localStorage.removeItem(STORAGE_KEYS.LICENSE_KEY);
    localStorage.removeItem(STORAGE_KEYS.INSTANCE_ID);
    setLicenseState({
      isValid: false,
      isActivated: false,
    });
  }, []);

  // 自动验证已保存的许可证
  const autoVerify = useCallback(() => {
    if (licenseState.licenseKey && licenseState.instanceId) {
      verify(licenseState.licenseKey, licenseState.instanceId);
    }
  }, [verify, licenseState.licenseKey, licenseState.instanceId]);

  return {
    // 状态
    licenseState,
    isLoading:
      verifyMutation.isPending || activateMutation.isPending || deactivateMutation.isPending,
    error: licenseState.error,

    // 操作函数
    verify,
    activate,
    deactivate,
    clearLicense,
    autoVerify,

    // Mutation 状态
    isVerifying: verifyMutation.isPending,
    isActivating: activateMutation.isPending,
    isDeactivating: deactivateMutation.isPending,
  };
}

// 获取许可证的配置选项
export interface GetLicenseOptions {
  /** 是否启用初始等待逻辑（用于支付成功页面） */
  enableInitialWait?: boolean;
  /** 初始等待时间（毫秒），默认 10 秒 */
  initialWaitTime?: number;
  /** 初始等待期内的重试间隔（毫秒），默认 1 秒 */
  initialRetryInterval?: number;
  /** 最大重试次数，默认 8 次 */
  maxRetries?: number;
}

/**
 * 获取许可证信息 Hook
 * 用于支付成功页面等场景
 */
export function useGetLicense(
  params: GetLicenseParams,
  enabled = true,
  options: GetLicenseOptions = {}
) {
  const {
    enableInitialWait = false,
    initialWaitTime = 10000, // 10 秒
    initialRetryInterval = 1000, // 1 秒
    maxRetries = 8,
  } = options;

  // 计算初始等待期内的重试次数
  const initialRetryCount = enableInitialWait
    ? Math.floor(initialWaitTime / initialRetryInterval)
    : 0;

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
      return result.license!;
    },
    enabled: enabled && (!!params.transactionId || !!params.checkoutId),
    retry: (failureCount, error) => {
      console.log(`License fetch attempt ${failureCount + 1} failed:`, error.message);

      // 总的最大重试次数 = 初始等待期重试次数 + 递增延迟重试次数
      const totalMaxRetries = initialRetryCount + maxRetries;

      if (failureCount < totalMaxRetries) {
        return true;
      }
      return false;
    },
    retryDelay: (attemptIndex) => {
      // 如果启用初始等待逻辑
      if (enableInitialWait && attemptIndex < initialRetryCount) {
        // 初始等待期：使用固定的短间隔重试
        console.log(
          `Initial wait period: retry ${
            attemptIndex + 1
          }/${initialRetryCount} after ${initialRetryInterval}ms`
        );
        return initialRetryInterval;
      }

      // 递增延迟期：使用原来的递增延迟策略
      const delayIndex = Math.max(
        0,
        enableInitialWait ? attemptIndex - initialRetryCount : attemptIndex
      );

      const delays = [1000, 2000, 3000, 5000, 8000, 10000, 15000, 20000];
      const delay = delays[delayIndex] || 20000;

      console.log(`Progressive delay period: retry ${attemptIndex + 1} after ${delay}ms`);
      return delay;
    },
    // 设置较长的 stale 时间，避免不必要的重新获取
    staleTime: 5 * 60 * 1000, // 5 分钟
    // 设置缓存时间
    gcTime: 10 * 60 * 1000, // 10 分钟
  });
}

/**
 * 许可证验证状态 Hook
 * 用于检查当前许可证状态
 */
export function useLicenseStatus() {
  const { licenseState, autoVerify, isLoading } = useLicense();

  // 在组件挂载时自动验证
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
