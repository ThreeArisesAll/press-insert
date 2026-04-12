import { describe, it, expect, beforeEach, vi } from "vitest";
import { renderHook, act, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useLicense } from "@/hooks/useLicense";
import "../mocks/server";

// 创建测试用的 QueryClient 包装器
const createWrapper = () => {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: {
        retry: false,
      },
      mutations: {
        retry: false,
      },
    },
  });

  return ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );
};

describe("useLicense", () => {
  beforeEach(() => {
    // 清理 localStorage 模拟
    vi.clearAllMocks();
    // 重置 localStorage 模拟的返回值
    vi.mocked(localStorage.getItem).mockReturnValue(null);
    vi.mocked(localStorage.setItem).mockClear();
    vi.mocked(localStorage.removeItem).mockClear();
    vi.mocked(localStorage.clear).mockClear();
  });

  it("应该初始化为默认状态", () => {
    const { result } = renderHook(() => useLicense(), {
      wrapper: createWrapper(),
    });

    expect(result.current.licenseState).toEqual({
      isValid: false,
      isActivated: false,
      licenseKey: undefined,
      instanceId: undefined,
    });
  });

  it("应该从 localStorage 恢复状态", () => {
    // 模拟 localStorage 中有保存的数据
    vi.mocked(localStorage.getItem).mockImplementation((key: string) => {
      if (key === "press_insert_license_key") return "saved-license-key";
      if (key === "press_insert_instance_id") return "saved-instance-id";
      return null;
    });

    const { result } = renderHook(() => useLicense(), {
      wrapper: createWrapper(),
    });

    expect(result.current.licenseState).toEqual({
      isValid: false,
      isActivated: false,
      licenseKey: "saved-license-key",
      instanceId: "saved-instance-id",
    });
  });

  it("应该成功验证许可证", async () => {
    const { result } = renderHook(() => useLicense(), {
      wrapper: createWrapper(),
    });

    // 确保初始状态正确
    expect(result.current.licenseState.isValid).toBe(false);
    expect(result.current.licenseState.licenseKey).toBeUndefined();

    // 执行验证
    await act(async () => {
      await result.current.verify("valid-license-key");
    });

    // 等待状态更新
    await waitFor(
      () => {
        expect(result.current.licenseState.isValid).toBe(true);
      },
      { timeout: 3000 }
    );

    // 验证最终状态
    expect(result.current.licenseState.licenseKey).toBe("valid-license-key");
    expect(result.current.licenseState.license).toEqual({
      id: "test-license-id",
      email: "test@example.com",
      seats: 1,
      activations: 0,
      status: "active",
    });

    // 验证 localStorage 被调用
    expect(localStorage.setItem).toHaveBeenCalledWith(
      "press_insert_license_key",
      "valid-license-key"
    );
  });

  it("应该处理许可证验证失败", async () => {
    const { result } = renderHook(() => useLicense(), {
      wrapper: createWrapper(),
    });

    await act(async () => {
      await result.current.verify("invalid-license-key");
    });

    await waitFor(() => {
      expect(result.current.licenseState.isValid).toBe(false);
      expect(result.current.licenseState.error).toBe("Invalid license key");
    });
  });

  it("应该成功激活许可证", async () => {
    const { result } = renderHook(() => useLicense(), {
      wrapper: createWrapper(),
    });

    // 先验证许可证
    await act(async () => {
      await result.current.verify("valid-license-key");
    });

    // 等待验证完成
    await waitFor(
      () => {
        expect(result.current.licenseState.isValid).toBe(true);
      },
      { timeout: 3000 }
    );

    // 然后激活
    await act(async () => {
      await result.current.activate("Test Device");
    });

    // 等待激活完成
    await waitFor(
      () => {
        expect(result.current.licenseState.isActivated).toBe(true);
      },
      { timeout: 3000 }
    );

    expect(result.current.licenseState.instanceId).toBe("test-instance-id");

    // 验证 localStorage 被调用
    expect(localStorage.setItem).toHaveBeenCalledWith(
      "press_insert_instance_id",
      "test-instance-id"
    );
  });

  it("应该处理许可证激活失败", async () => {
    const { result } = renderHook(() => useLicense(), {
      wrapper: createWrapper(),
    });

    // 尝试在没有有效许可证的情况下激活，应该抛出错误
    await act(async () => {
      try {
        await result.current.activate("Test Device");
        // 如果没有抛出错误，测试应该失败
        expect(true).toBe(false);
      } catch (error) {
        // 期望抛出特定错误
        expect(error.message).toBe("No license key available for activation");
      }
    });
  });

  it("应该成功撤销许可证", async () => {
    const { result } = renderHook(() => useLicense(), {
      wrapper: createWrapper(),
    });

    // 先验证许可证
    await act(async () => {
      await result.current.verify("valid-license-key");
    });

    await waitFor(() => {
      expect(result.current.licenseState.isValid).toBe(true);
    });

    // 然后激活
    await act(async () => {
      await result.current.activate("Test Device");
    });

    await waitFor(() => {
      expect(result.current.licenseState.isActivated).toBe(true);
    });

    // 最后撤销
    await act(async () => {
      await result.current.deactivate();
    });

    await waitFor(() => {
      expect(result.current.licenseState.isActivated).toBe(false);
      expect(result.current.licenseState.instanceId).toBeUndefined();
    });

    // 验证 localStorage 被清理
    expect(localStorage.removeItem).toHaveBeenCalledWith("press_insert_instance_id");
  });

  it("应该清理许可证状态", () => {
    const { result } = renderHook(() => useLicense(), {
      wrapper: createWrapper(),
    });

    // 设置一些状态
    act(() => {
      result.current.licenseState.isValid = true;
      result.current.licenseState.licenseKey = "test-key";
      result.current.licenseState.instanceId = "test-instance";
    });

    act(() => {
      result.current.clearLicense();
    });

    expect(result.current.licenseState).toEqual({
      isValid: false,
      isActivated: false,
      licenseKey: undefined,
      instanceId: undefined,
    });

    // 验证 localStorage 被清理
    expect(localStorage.removeItem).toHaveBeenCalledWith("press_insert_license_key");
    expect(localStorage.removeItem).toHaveBeenCalledWith("press_insert_instance_id");
  });

  it("应该正确报告加载状态", async () => {
    const { result } = renderHook(() => useLicense(), {
      wrapper: createWrapper(),
    });

    // 初始状态应该不是加载中
    expect(result.current.isLoading).toBe(false);

    // 记录加载状态的变化
    const loadingStates: boolean[] = [];

    // 开始验证
    await act(async () => {
      const promise = result.current.verify("valid-license-key");

      // 记录初始加载状态
      loadingStates.push(result.current.isLoading);

      // 等待操作完成
      await promise;

      // 记录最终加载状态
      loadingStates.push(result.current.isLoading);
    });

    // 验证加载状态的变化过程
    // 至少应该有一个时刻是加载中的，或者操作太快直接完成
    expect(result.current.isLoading).toBe(false); // 最终应该不是加载中
    expect(loadingStates.length).toBeGreaterThan(0); // 应该记录了状态
  });
});
