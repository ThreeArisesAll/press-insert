import { http, HttpResponse } from "msw";
import type { VerifyLicenseRequest, ActivateLicenseRequest, DeactivateLicenseRequest } from "@/lib/license-api";

const API_BASE_URL = `${import.meta.env.VITE_SUPABASE_URL}/functions/v1`;

export const handlers = [
  // Verify license API
  http.post(`${API_BASE_URL}/verify-license`, async ({ request }) => {
    const body = (await request.json()) as VerifyLicenseRequest;

    // Simulate network error
    if (body.licenseKey === "network-error-key") {
      return HttpResponse.json({ valid: false, error: "Network error during verification" }, { status: 500 });
    }

    if (body.licenseKey === "valid-license-key") {
      return HttpResponse.json({
        valid: true,
        license: { id: "test-license-id", email: "test@example.com", seats: 1, activations: 0, status: "active" },
      });
    }

    return HttpResponse.json({ valid: false, error: "Invalid license key" }, { status: 400 });
  }),

  // Activate license API
  http.post(`${API_BASE_URL}/activate-license`, async ({ request }) => {
    const body = (await request.json()) as ActivateLicenseRequest;

    // Simulate network error
    if (body.licenseKey === "network-error-key") {
      return HttpResponse.json({ success: false, error: "Network error during activation" }, { status: 500 });
    }

    if (body.licenseKey === "valid-license-key") {
      return HttpResponse.json({
        success: true,
        instanceId: "test-instance-id",
        activation: { id: "test-activation-id", deviceLabel: body.deviceLabel, activatedAt: new Date().toISOString() },
      });
    }

    return HttpResponse.json({ success: false, error: "License not found" }, { status: 404 });
  }),

  // Deactivate license API
  http.post(`${API_BASE_URL}/deactivate-license`, async ({ request }) => {
    const body = (await request.json()) as DeactivateLicenseRequest;

    // Check required parameters
    if (!body.licenseKey || !body.instanceId) {
      return HttpResponse.json(
        { success: false, error: "Missing required parameters: licenseKey and instanceId" },
        { status: 400 },
      );
    }

    // Simulate network error
    if (body.instanceId === "network-error-instance") {
      return HttpResponse.json({ success: false, error: "Network error during deactivation" }, { status: 500 });
    }

    // Validate license key
    if (body.licenseKey !== "valid-license-key") {
      return HttpResponse.json({ success: false, error: "Invalid license key" }, { status: 400 });
    }

    // Validate instance ID
    if (body.instanceId === "test-instance-id") {
      return HttpResponse.json({ success: true, message: "License deactivated successfully" });
    }

    return HttpResponse.json({ success: false, error: "Instance not found" }, { status: 404 });
  }),

  // Get license info API (GET method)
  http.get(`${API_BASE_URL}/get-license`, ({ request }) => {
    const url = new URL(request.url);
    const transactionId = url.searchParams.get("transaction_id");
    const checkoutId = url.searchParams.get("checkout_id");

    // Simulate network error
    if (transactionId === "network-error-transaction" || checkoutId === "network-error-checkout") {
      return HttpResponse.json({ success: false, error: "Network error while fetching license" }, { status: 500 });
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

    return HttpResponse.json({ success: false, error: "License not found" }, { status: 404 });
  }),
];
