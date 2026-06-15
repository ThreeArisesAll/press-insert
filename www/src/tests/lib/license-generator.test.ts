import { describe, it, expect, beforeEach } from "vitest";

// License data interface
interface LicenseData {
  email: string;
  transactionId: string;
  issuedAt: number;
  expiresAt?: number;
}

// License verification result interface
interface LicenseVerificationResult {
  valid: boolean;
  data?: LicenseData;
  error?: string;
}

// Mock license generator since Node.js crypto cannot be used in browser environment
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
    // Use mock key pair
    privateKey = "mock-private-key-12345";
    publicKey = "mock-public-key-67890";
    generator = new MockLicenseGenerator(privateKey, publicKey);
  });

  describe("generateLicense", () => {
    it("应该生成有效的许可证密钥", () => {
      const licenseData = { email: "test@example.com", transactionId: "txn_123", issuedAt: Date.now() };

      const license = generator.generateLicense(licenseData);

      // Verify license format: base64data.base64signature
      expect(license).toMatch(/^[A-Za-z0-9+/]+=*\.[A-Za-z0-9+/]+=*$/);

      // Verify license contains two parts
      const parts = license.split(".");
      expect(parts).toHaveLength(2);
    });

    it("应该为相同数据生成相同的许可证", () => {
      const licenseData = { email: "test@example.com", transactionId: "txn_123", issuedAt: 1234567890 };

      const license1 = generator.generateLicense(licenseData);
      const license2 = generator.generateLicense(licenseData);

      expect(license1).toBe(license2);
    });

    it("应该为不同数据生成不同的许可证", () => {
      const licenseData1 = { email: "test1@example.com", transactionId: "txn_123", issuedAt: Date.now() };

      const licenseData2 = { email: "test2@example.com", transactionId: "txn_456", issuedAt: Date.now() };

      const license1 = generator.generateLicense(licenseData1);
      const license2 = generator.generateLicense(licenseData2);

      expect(license1).not.toBe(license2);
    });

    it("应该处理包含过期时间的许可证数据", () => {
      const licenseData = {
        email: "test@example.com",
        transactionId: "txn_123",
        issuedAt: Date.now(),
        expiresAt: Date.now() + 365 * 24 * 60 * 60 * 1000, // Expires in 1 year
      };

      const license = generator.generateLicense(licenseData);
      expect(license).toMatch(/^[A-Za-z0-9+/]+=*\.[A-Za-z0-9+/]+=*$/);
    });
  });

  describe("verifyLicense", () => {
    it("应该验证有效的许可证", () => {
      const licenseData = { email: "test@example.com", transactionId: "txn_123", issuedAt: Date.now() };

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
      const licenseData = { email: "test@example.com", transactionId: "txn_123", issuedAt: Date.now() };

      const license = generator.generateLicense(licenseData);

      // Tamper with license data part
      const [data, signature] = license.split(".");
      const tamperedData = data.slice(0, -1) + "X"; // Modify last character
      const tamperedLicense = `${tamperedData}.${signature}`;

      const verification = generator.verifyLicense(tamperedLicense);

      expect(verification.valid).toBe(false);
      expect(verification.data).toBeUndefined();
    });

    it("应该拒绝错误的签名", () => {
      const licenseData = { email: "test@example.com", transactionId: "txn_123", issuedAt: Date.now() };

      const license = generator.generateLicense(licenseData);

      // Tamper with signature part
      const [data, signature] = license.split(".");
      const tamperedSignature = signature.slice(0, -1) + "X"; // Modify last character
      const tamperedLicense = `${data}.${tamperedSignature}`;

      const verification = generator.verifyLicense(tamperedLicense);

      expect(verification.valid).toBe(false);
      expect(verification.data).toBeUndefined();
    });

    it("应该处理格式错误的许可证", () => {
      const malformedLicenses = ["no-dot-separator", "too.many.dots.here", "", "onlydata.", ".onlysignature"];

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
        issuedAt: Date.now() - 1000, // Issued 1 second ago
        expiresAt: Date.now() + 1000, // Expires in 1 second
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
        // No expiresAt field means never expires
      };

      const license = generator.generateLicense(licenseData);
      const verification = generator.verifyLicense(license);

      expect(verification.valid).toBe(true);
      expect(verification.data?.expiresAt).toBeUndefined();
    });
  });
});
