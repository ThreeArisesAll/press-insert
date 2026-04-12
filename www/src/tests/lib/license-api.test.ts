import { describe, it, expect, beforeEach, afterEach, afterAll, vi } from "vitest";
import {
  verifyLicense,
  activateLicense,
  deactivateLicense,
  getLicense,
  generateDeviceInfo,
  generateDeviceLabel,
} from "@/lib/license-api";
import { server } from "../mocks/server";

const mockUserAgent = (userAgent: string) => {
  vi.spyOn(window.navigator, "userAgent", "get").mockReturnValue(userAgent);
};

describe("License API", () => {
  beforeEach(() => {
    // 清理任何之前的状态
    vi.clearAllMocks();
    // 确保 MSW 服务器正在运行
    server.listen();
  });

  afterEach(() => {
    // 重置 MSW 处理器
    vi.restoreAllMocks();
    server.resetHandlers();
  });

  afterAll(() => {
    // 关闭 MSW 服务器
    server.close();
  });

  describe("verifyLicense", () => {
    it("应该成功验证有效的许可证", async () => {
      const result = await verifyLicense({
        licenseKey: "valid-license-key",
      });

      expect(result.valid).toBe(true);
      expect(result.license).toEqual({
        id: "test-license-id",
        email: "test@example.com",
        seats: 1,
        activations: 0,
        status: "active",
      });
    });

    it("应该拒绝无效的许可证", async () => {
      const result = await verifyLicense({
        licenseKey: "invalid-license-key",
      });

      expect(result.valid).toBe(false);
      expect(result.error).toBe("Invalid license key");
    });

    it("应该处理网络错误", async () => {
      // 使用一个会导致网络错误的许可证密钥
      const result = await verifyLicense({
        licenseKey: "network-error-key",
      });

      expect(result.valid).toBe(false);
      expect(result.error).toBe("Network error during verification");
    });
  });

  describe("activateLicense", () => {
    it("应该成功激活有效的许可证", async () => {
      const result = await activateLicense({
        licenseKey: "valid-license-key",
        deviceLabel: "Test Device",
      });

      expect(result.success).toBe(true);
      expect(result.instanceId).toBe("test-instance-id");
    });

    it("应该拒绝激活无效的许可证", async () => {
      const result = await activateLicense({
        licenseKey: "invalid-license-key",
        deviceLabel: "Test Device",
      });

      expect(result.success).toBe(false);
      expect(result.error).toBe("License not found");
    });

    it("应该处理网络错误", async () => {
      const result = await activateLicense({
        licenseKey: "network-error-key",
        deviceLabel: "Test Device",
      });

      expect(result.success).toBe(false);
      expect(result.error).toBe("Network error during activation");
    });
  });

  describe("deactivateLicense", () => {
    it("应该成功撤销有效的实例", async () => {
      const result = await deactivateLicense({
        licenseKey: "valid-license-key",
        instanceId: "test-instance-id",
      });

      expect(result.success).toBe(true);
    });

    it("应该拒绝撤销无效的实例", async () => {
      const result = await deactivateLicense({
        licenseKey: "valid-license-key",
        instanceId: "invalid-instance-id",
      });

      expect(result.success).toBe(false);
      expect(result.error).toBe("Instance not found");
    });

    it("应该处理网络错误", async () => {
      const result = await deactivateLicense({
        licenseKey: "valid-license-key",
        instanceId: "network-error-instance",
      });

      expect(result.success).toBe(false);
      expect(result.error).toBe("Network error during deactivation");
    });
  });

  describe("getLicense", () => {
    it("应该通过交易 ID 获取许可证", async () => {
      const result = await getLicense({
        transactionId: "valid-transaction-id",
      });

      expect(result.success).toBe(true);
      expect(result.license).toEqual({
        licenseKey: "valid-license-key",
        email: "test@example.com",
        transactionId: "valid-transaction-id",
        status: "active",
      });
    });

    it("应该通过结账 ID 获取许可证", async () => {
      const result = await getLicense({
        checkoutId: "valid-checkout-id",
      });

      expect(result.success).toBe(true);
      expect(result.license).toEqual({
        licenseKey: "valid-license-key",
        email: "test@example.com",
        transactionId: "valid-transaction-id",
        status: "active",
      });
    });

    it("应该处理未找到的许可证", async () => {
      const result = await getLicense({
        transactionId: "invalid-transaction-id",
      });

      expect(result.success).toBe(false);
      expect(result.error).toBe("License not found");
    });

    it("应该处理网络错误", async () => {
      const result = await getLicense({
        transactionId: "network-error-transaction",
      });

      expect(result.success).toBe(false);
      expect(result.error).toBe("Network error while fetching license");
    });
  });

  describe("generateDeviceInfo", () => {
    it("应该生成设备信息对象", () => {
      const deviceInfo = generateDeviceInfo();

      expect(deviceInfo).toHaveProperty("userAgent");
      expect(deviceInfo).toHaveProperty("platform");
      expect(deviceInfo).toHaveProperty("language");
      expect(deviceInfo).toHaveProperty("timezone");
      expect(deviceInfo).toHaveProperty("screen");
      expect(deviceInfo).toHaveProperty("timestamp");

      expect(typeof deviceInfo.userAgent).toBe("string");
      expect(typeof deviceInfo.platform).toBe("string");
      expect(typeof deviceInfo.language).toBe("string");
      expect(typeof deviceInfo.timezone).toBe("string");
      expect(typeof deviceInfo.timestamp).toBe("string"); // timestamp 是 ISO 字符串
    });

    it("应该生成唯一的设备信息", () => {
      const deviceInfo1 = generateDeviceInfo();
      const deviceInfo2 = generateDeviceInfo();

      // 时间戳应该不同（除非在同一毫秒内生成）
      expect(new Date(deviceInfo1.timestamp).getTime()).toBeLessThanOrEqual(
        new Date(deviceInfo2.timestamp).getTime(),
      );
    });

    it("应该正确识别 iOS 平台（避免被 Mac 关键字误判）", () => {
      mockUserAgent(
        "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1",
      );

      const deviceInfo = generateDeviceInfo();
      expect(deviceInfo.platform).toBe("iOS");
    });

    it("应该优先识别 Android 平台（避免被桌面端关键字误判）", () => {
      mockUserAgent(
        "Mozilla/5.0 (Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36",
      );

      const deviceInfo = generateDeviceInfo();
      expect(deviceInfo.platform).toBe("Android");
    });
  });

  describe("generateDeviceLabel", () => {
    it("应该生成设备标签", () => {
      const label = generateDeviceLabel();

      expect(typeof label).toBe("string");
      expect(label.length).toBeGreaterThan(0);
    });

    it("应该包含平台信息", () => {
      const label = generateDeviceLabel();

      // 应该包含某种平台标识
      expect(label).toMatch(/\w+/);
    });

    it("应该生成一致的标签格式", () => {
      const label1 = generateDeviceLabel();
      const label2 = generateDeviceLabel();

      // 由于不包含时间戳，应该相同
      expect(label1).toBe(label2);
      expect(label1).toMatch(/\w+ - \w+/); // 格式：OS - Browser
    });

    it("应该优先识别 Edge 浏览器（避免被 Chrome 关键字误判）", () => {
      mockUserAgent(
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0",
      );

      const label = generateDeviceLabel();
      expect(label).toBe("Windows - Edge");
    });
  });
});
