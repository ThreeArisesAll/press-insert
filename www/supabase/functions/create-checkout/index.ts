import { generateOpaqueToken, sha256Hex } from "../_shared/crypto.ts";
import { corsPreflightResponse, jsonResponse, requireAllowedOrigin } from "../_shared/http.ts";
import { createCheckout } from "../_shared/lemonsqueezy.ts";
import {
  createServiceRoleClient,
  enforceRateLimit,
  getAllowedWebOrigins,
} from "../_shared/rate-limit.ts";

interface CheckoutRequest {
  email?: string;
}

function getRequiredIntEnv(name: string): number {
  const raw = Deno.env.get(name);
  if (!raw) {
    throw new Error(`Missing required environment variable: ${name}`);
  }

  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    throw new Error(`Environment variable ${name} must be a positive number`);
  }

  return parsed;
}

function getSiteUrl(): string {
  const configured = Deno.env.get("SITE_URL");
  if (!configured) {
    throw new Error("Missing required environment variable: SITE_URL");
  }

  try {
    const parsed = new URL(configured);
    if (parsed.protocol !== "https:") {
      throw new Error("SITE_URL must use HTTPS");
    }
    return configured.replace(/\/$/, "");
  } catch {
    throw new Error("SITE_URL must be configured as an HTTPS URL");
  }
}

Deno.serve(async (request: Request) => {
  const allowedOrigins = getAllowedWebOrigins();
  if (allowedOrigins.length === 0) {
    return jsonResponse(request.headers.get("origin"), 500, {
      success: false,
      error: "Public origin allowlist is not configured",
    });
  }

  const originCheck = requireAllowedOrigin(request, allowedOrigins);
  const origin = originCheck.origin;

  if (request.method === "OPTIONS") {
    return corsPreflightResponse(request.headers.get("origin"), allowedOrigins);
  }

  if (originCheck.response) {
    return originCheck.response;
  }

  if (request.method !== "POST") {
    return jsonResponse(
      origin,
      405,
      { success: false, error: "Method not allowed" },
      { allowedOrigins }
    );
  }

  try {
    const payload = (await request.json()) as CheckoutRequest;
    const email =
      typeof payload?.email === "string" && payload.email.trim().length > 0
        ? payload.email.trim().toLowerCase()
        : undefined;

    const storeId = getRequiredIntEnv("LEMON_SQUEEZY_STORE_ID");
    const variantId = getRequiredIntEnv("LEMON_SQUEEZY_VARIANT_ID");
    const siteUrl = getSiteUrl();
    const supabase = createServiceRoleClient();
    const rateLimitResult = await enforceRateLimit({
      allowedOrigins,
      maxRequests: 5,
      request,
      scope: "create-checkout",
      supabase,
      windowSeconds: 300,
      extraFingerprintParts: [email],
    });

    if (rateLimitResult.response) {
      return rateLimitResult.response;
    }

    const claimToken = generateOpaqueToken(32);
    const claimTokenHash = await sha256Hex(claimToken);

    const redirectUrl = `${siteUrl}/payment/success?claim_token=${encodeURIComponent(claimToken)}`;

    const checkout = await createCheckout({
      storeId,
      variantId,
      redirectUrl,
      email,
      custom: {
        claim_token: claimToken,
        source: "press-insert-www",
      },
    });

    const checkoutIdNumber = Number(checkout.id);
    const claimTokenExpiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();

    const { error } = await supabase.from("purchase_sessions").insert({
      claim_token_hash: claimTokenHash,
      claim_token_expires_at: claimTokenExpiresAt,
      lemon_checkout_id: Number.isFinite(checkoutIdNumber) ? checkoutIdNumber : null,
      email,
      status: "pending",
    });

    if (error) {
      console.error("[create-checkout] failed to persist purchase session", error);
      return jsonResponse(
        origin,
        500,
        {
          success: false,
          error: "Failed to initialize checkout session",
        },
        {
          allowedOrigins,
        }
      );
    }

    return jsonResponse(
      origin,
      200,
      {
        success: true,
        checkoutUrl: checkout.url,
      },
      {
        allowedOrigins,
      }
    );
  } catch (error) {
    console.error("[create-checkout] unexpected error", error);
    return jsonResponse(
      origin,
      500,
      {
        success: false,
        error: error instanceof Error ? error.message : "Unexpected checkout error",
      },
      {
        allowedOrigins,
      }
    );
  }
});
