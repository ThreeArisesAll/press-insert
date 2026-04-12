import { http, HttpResponse } from "msw";
import type {
  VerifyLicenseRequest,
  ActivateLicenseRequest,
  DeactivateLicenseRequest,
} from "@/lib/license-api";

// 使用测试环境的 Supabase URL，与 setup.ts 中的配置保持一致
const API_BASE_URL = "https://tsuqudqwgkuevsvngtav.supabase.co/functions/v1";

export const handlers = [
  // 验证许可证 API
  http.post(`${API_BASE_URL}/verify-license`, async ({ request }) => {
    const body = (await request.json()) as VerifyLicenseRequest;

    // 模拟网络错误
    if (body.licenseKey === "network-error-key") {
      return HttpResponse.json(
        {
          valid: false,
          error: "Network error during verification",
        },
        { status: 500 },
      );
    }

    if (body.licenseKey === "valid-license-key") {
      return HttpResponse.json({
        valid: true,
        license: {
          id: "test-license-id",
          email: "test@example.com",
          seats: 1,
          activations: 0,
          status: "active",
        },
      });
    }

    return HttpResponse.json(
      {
        valid: false,
        error: "Invalid license key",
      },
      { status: 400 },
    );
  }),

  // 激活许可证 API
  http.post(`${API_BASE_URL}/activate-license`, async ({ request }) => {
    const body = (await request.json()) as ActivateLicenseRequest;

    // 模拟网络错误
    if (body.licenseKey === "network-error-key") {
      return HttpResponse.json(
        {
          success: false,
          error: "Network error during activation",
        },
        { status: 500 },
      );
    }

    if (body.licenseKey === "valid-license-key") {
      return HttpResponse.json({
        success: true,
        instanceId: "test-instance-id",
        activation: {
          id: "test-activation-id",
          deviceLabel: body.deviceLabel,
          activatedAt: new Date().toISOString(),
        },
      });
    }

    return HttpResponse.json(
      {
        success: false,
        error: "License not found",
      },
      { status: 404 },
    );
  }),

  // 撤销许可证 API
  http.post(`${API_BASE_URL}/deactivate-license`, async ({ request }) => {
    const body = (await request.json()) as DeactivateLicenseRequest;

    // 检查必需的参数
    if (!body.licenseKey || !body.instanceId) {
      return HttpResponse.json(
        {
          success: false,
          error: "Missing required parameters: licenseKey and instanceId",
        },
        { status: 400 },
      );
    }

    // 模拟网络错误
    if (body.instanceId === "network-error-instance") {
      return HttpResponse.json(
        {
          success: false,
          error: "Network error during deactivation",
        },
        { status: 500 },
      );
    }

    // 验证许可证密钥
    if (body.licenseKey !== "valid-license-key") {
      return HttpResponse.json(
        {
          success: false,
          error: "Invalid license key",
        },
        { status: 400 },
      );
    }

    // 验证实例 ID
    if (body.instanceId === "test-instance-id") {
      return HttpResponse.json({
        success: true,
        message: "License deactivated successfully",
      });
    }

    return HttpResponse.json(
      {
        success: false,
        error: "Instance not found",
      },
      { status: 404 },
    );
  }),

  // 获取许可证信息 API (GET 方法)
  http.get(`${API_BASE_URL}/get-license`, ({ request }) => {
    const url = new URL(request.url);
    const transactionId = url.searchParams.get("transaction_id");
    const checkoutId = url.searchParams.get("checkout_id");

    // 模拟网络错误
    if (transactionId === "network-error-transaction" || checkoutId === "network-error-checkout") {
      return HttpResponse.json(
        {
          success: false,
          error: "Network error while fetching license",
        },
        { status: 500 },
      );
    }

    if (transactionId === "valid-transaction-id" || checkoutId === "valid-checkout-id") {
      return HttpResponse.json({
        success: true,
        license: {
          licenseKey: "valid-license-key",
          email: "test@example.com",
          transactionId: "valid-transaction-id",
          status: "active",
        },
      });
    }

    return HttpResponse.json(
      {
        success: false,
        error: "License not found",
      },
      { status: 404 },
    );
  }),
];
