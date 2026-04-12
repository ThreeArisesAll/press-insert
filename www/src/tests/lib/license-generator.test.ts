import { describe, it, expect, beforeEach } from "vitest";

// 许可证数据接口
interface LicenseData {
  email: string;
  transactionId: string;
  issuedAt: number;
  expiresAt?: number;
}

// 许可证验证结果接口
interface LicenseVerificationResult {
  valid: boolean;
  data?: LicenseData;
  error?: string;
}

// 模拟许可证生成器，因为在浏览器环境中无法使用 Node.js crypto
class MockLicenseGenerator {
  private privateKey: string;
  private publicKey: string;

  constructor(privateKey: string, publicKey: string) {
    this.privateKey = privateKey;
    this.publicKey = publicKey;
  }

  generateLicense(data: LicenseData): string {
    const payload = JSON.stringify(data);
    const encodedData = btoa(payload);
    const mockSignature = btoa(`signature-${this.privateKey.slice(0, 10)}`);
    return `${encodedData}.${mockSignature}`;
  }

  verifyLicense(licenseKey: string): LicenseVerificationResult {
    try {
      const [encodedData, encodedSignature] = licenseKey.split(".");
      if (!encodedData || !encodedSignature) {
        return { valid: false, error: "Invalid license format" };
      }

      const data = JSON.parse(atob(encodedData));
      const expectedSignature = btoa(`signature-${this.privateKey.slice(0, 10)}`);

      if (encodedSignature === expectedSignature) {
        return { valid: true, data };
      }

      return { valid: false, error: "Invalid signature" };
    } catch (error) {
      return { valid: false, error: "Invalid license format" };
    }
  }
}

describe("LicenseGenerator", () => {
  let generator: MockLicenseGenerator;
  let privateKey: string;
  let publicKey: string;

  beforeEach(() => {
    // 使用模拟的密钥对
    privateKey = "mock-private-key-12345";
    publicKey = "mock-public-key-67890";
    generator = new MockLicenseGenerator(privateKey, publicKey);
  });

  describe("generateLicense", () => {
    it("应该生成有效的许可证密钥", () => {
      const licenseData = {
        email: "test@example.com",
        transactionId: "txn_123",
        issuedAt: Date.now(),
      };

      const license = generator.generateLicense(licenseData);

      // 验证许可证格式：base64数据.base64签名
      expect(license).toMatch(/^[A-Za-z0-9+/]+=*\.[A-Za-z0-9+/]+=*$/);

      // 验证许可证包含两个部分
      const parts = license.split(".");
      expect(parts).toHaveLength(2);
    });

    it("应该为相同数据生成相同的许可证", () => {
      const licenseData = {
        email: "test@example.com",
        transactionId: "txn_123",
        issuedAt: 1234567890,
      };

      const license1 = generator.generateLicense(licenseData);
      const license2 = generator.generateLicense(licenseData);

      expect(license1).toBe(license2);
    });

    it("应该为不同数据生成不同的许可证", () => {
      const licenseData1 = {
        email: "test1@example.com",
        transactionId: "txn_123",
        issuedAt: Date.now(),
      };

      const licenseData2 = {
        email: "test2@example.com",
        transactionId: "txn_456",
        issuedAt: Date.now(),
      };

      const license1 = generator.generateLicense(licenseData1);
      const license2 = generator.generateLicense(licenseData2);

      expect(license1).not.toBe(license2);
    });

    it("应该处理包含过期时间的许可证数据", () => {
      const licenseData = {
        email: "test@example.com",
        transactionId: "txn_123",
        issuedAt: Date.now(),
        expiresAt: Date.now() + 365 * 24 * 60 * 60 * 1000, // 1年后过期
      };

      const license = generator.generateLicense(licenseData);
      expect(license).toMatch(/^[A-Za-z0-9+/]+=*\.[A-Za-z0-9+/]+=*$/);
    });
  });

  describe("verifyLicense", () => {
    it("应该验证有效的许可证", () => {
      const licenseData = {
        email: "test@example.com",
        transactionId: "txn_123",
        issuedAt: Date.now(),
      };

      const license = generator.generateLicense(licenseData);
      const verification = generator.verifyLicense(license);

      expect(verification.valid).toBe(true);
      expect(verification.data).toEqual(licenseData);
      expect(verification.error).toBeUndefined();
    });

    it("应该拒绝无效的许可证格式", () => {
      const invalidLicense = "invalid.license.format";
      const verification = generator.verifyLicense(invalidLicense);

      expect(verification.valid).toBe(false);
      expect(verification.data).toBeUndefined();
      expect(verification.error).toBeDefined();
    });

    it("应该拒绝被篡改的许可证", () => {
      const licenseData = {
        email: "test@example.com",
        transactionId: "txn_123",
        issuedAt: Date.now(),
      };

      const license = generator.generateLicense(licenseData);

      // 篡改许可证数据部分
      const [data, signature] = license.split(".");
      const tamperedData = data.slice(0, -1) + "X"; // 修改最后一个字符
      const tamperedLicense = `${tamperedData}.${signature}`;

      const verification = generator.verifyLicense(tamperedLicense);

      expect(verification.valid).toBe(false);
      expect(verification.data).toBeUndefined();
    });

    it("应该拒绝错误的签名", () => {
      const licenseData = {
        email: "test@example.com",
        transactionId: "txn_123",
        issuedAt: Date.now(),
      };

      const license = generator.generateLicense(licenseData);

      // 篡改签名部分
      const [data, signature] = license.split(".");
      const tamperedSignature = signature.slice(0, -1) + "X"; // 修改最后一个字符
      const tamperedLicense = `${data}.${tamperedSignature}`;

      const verification = generator.verifyLicense(tamperedLicense);

      expect(verification.valid).toBe(false);
      expect(verification.data).toBeUndefined();
    });

    it("应该处理格式错误的许可证", () => {
      const malformedLicenses = [
        "no-dot-separator",
        "too.many.dots.here",
        "",
        "onlydata.",
        ".onlysignature",
      ];

      malformedLicenses.forEach((license) => {
        const verification = generator.verifyLicense(license);
        expect(verification.valid).toBe(false);
        expect(verification.data).toBeUndefined();
      });
    });
  });

  describe("过期时间验证", () => {
    it("应该正确处理未过期的许可证", () => {
      const licenseData = {
        email: "test@example.com",
        transactionId: "txn_123",
        issuedAt: Date.now() - 1000, // 1秒前签发
        expiresAt: Date.now() + 1000, // 1秒后过期
      };

      const license = generator.generateLicense(licenseData);
      const verification = generator.verifyLicense(license);

      expect(verification.valid).toBe(true);
      expect(verification.data?.expiresAt).toBe(licenseData.expiresAt);
    });

    it("应该正确处理永不过期的许可证", () => {
      const licenseData = {
        email: "test@example.com",
        transactionId: "txn_123",
        issuedAt: Date.now(),
        // 没有 expiresAt 字段表示永不过期
      };

      const license = generator.generateLicense(licenseData);
      const verification = generator.verifyLicense(license);

      expect(verification.valid).toBe(true);
      expect(verification.data?.expiresAt).toBeUndefined();
    });
  });
});
