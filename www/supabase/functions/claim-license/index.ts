import { sha256Hex } from "../_shared/crypto.ts";
import { corsPreflightResponse, jsonResponse, requireAllowedOrigin } from "../_shared/http.ts";
import { listLicenseKeysByOrderId } from "../_shared/lemonsqueezy.ts";
import {
  createServiceRoleClient,
  enforceRateLimit,
  getAllowedWebOrigins,
} from "../_shared/rate-limit.ts";

interface ClaimLicenseRequest {
  claimToken?: string;
}

type LicenseStatus = "active" | "inactive" | "refunded" | "revoked";
const CLAIM_TOKEN_ALREADY_USED_ERROR = "Claim token already used";

function isSessionExpired(expiresAt: string | null): boolean {
  if (!expiresAt) {
    return true;
  }

  const timestamp = Date.parse(expiresAt);
  if (Number.isNaN(timestamp)) {
    return true;
  }

  return timestamp < Date.now();
}

function mapLemonLicenseStatus(status: string | null): LicenseStatus {
  const normalized = status?.toLowerCase() ?? "";
  if (normalized === "refunded") return "refunded";
  if (normalized === "disabled" || normalized === "expired") return "revoked";
  if (normalized === "inactive") return "inactive";
  return "active";
}

function mapSessionStatusToLicenseStatus(status: string | null): LicenseStatus {
  const normalized = status?.toLowerCase() ?? "";
  if (normalized === "refunded") return "refunded";
  if (normalized === "revoked" || normalized === "cancelled") return "revoked";
  if (normalized === "active") return "active";
  return "inactive";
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
    const payload = (await request.json()) as ClaimLicenseRequest;
    const claimToken = payload?.claimToken?.trim();

    if (!claimToken || claimToken.length < 32) {
      return jsonResponse(
        origin,
        400,
        {
          success: false,
          error: "Invalid claim token",
        },
        {
          allowedOrigins,
        }
      );
    }

    const claimTokenHash = await sha256Hex(claimToken);

    const supabase = createServiceRoleClient();
    const rateLimitResult = await enforceRateLimit({
      allowedOrigins,
      maxRequests: 12,
      request,
      scope: "claim-license",
      supabase,
      windowSeconds: 300,
      extraFingerprintParts: [claimTokenHash],
    });

    if (rateLimitResult.response) {
      return rateLimitResult.response;
    }

    const { data: session, error: sessionError } = await supabase
      .from("purchase_sessions")
      .select("*")
      .eq("claim_token_hash", claimTokenHash)
      .maybeSingle();

    if (sessionError) {
      console.error("[claim-license] failed to load purchase session", sessionError);
      return jsonResponse(
        origin,
        500,
        { success: false, error: "Failed to resolve purchase session" },
        {
          allowedOrigins,
        }
      );
    }

    if (!session) {
      return jsonResponse(
        origin,
        404,
        {
          success: false,
          error: "Purchase session not found",
        },
        {
          allowedOrigins,
        }
      );
    }

    if (isSessionExpired(session.claim_token_expires_at)) {
      return jsonResponse(
        origin,
        410,
        {
          success: false,
          error: "Claim token expired",
        },
        {
          allowedOrigins,
        }
      );
    }

    if (session.claimed_at) {
      return jsonResponse(
        origin,
        409,
        {
          success: false,
          error: CLAIM_TOKEN_ALREADY_USED_ERROR,
        },
        {
          allowedOrigins,
        }
      );
    }

    if (
      session.status === "refunded" ||
      session.status === "revoked" ||
      session.status === "cancelled"
    ) {
      return jsonResponse(
        origin,
        409,
        {
          success: false,
          error: "This purchase is no longer eligible for activation",
        },
        {
          allowedOrigins,
        }
      );
    }

    let licenseKey: string | null = session.license_key;
    let lemonLicenseKeyId: number | null = session.lemon_license_key_id;
    let resolvedStatus: LicenseStatus = mapSessionStatusToLicenseStatus(session.status);

    const lemonOrderId =
      typeof session.lemon_order_id === "number"
        ? session.lemon_order_id
        : Number.isFinite(Number(session.lemon_order_id))
        ? Number(session.lemon_order_id)
        : null;

    if (!licenseKey && lemonOrderId) {
      const licenseKeys = await listLicenseKeysByOrderId(lemonOrderId);
      const preferred =
        licenseKeys.find((item) => item.status?.toLowerCase() === "active") ??
        licenseKeys.find((item) => item.status?.toLowerCase() === "inactive") ??
        licenseKeys[0];

      if (preferred) {
        licenseKey = preferred.key;
        lemonLicenseKeyId = preferred.id;
        resolvedStatus = mapLemonLicenseStatus(preferred.status);

        const nextSessionStatus =
          resolvedStatus === "active"
            ? "active"
            : resolvedStatus === "revoked" || resolvedStatus === "refunded"
            ? "revoked"
            : "paid";

        const { error: updateSessionError } = await supabase
          .from("purchase_sessions")
          .update({
            license_key: licenseKey,
            lemon_license_key_id: lemonLicenseKeyId,
            status: nextSessionStatus,
          })
          .eq("id", session.id);

        if (updateSessionError) {
          console.error(
            "[claim-license] failed to update session with license key",
            updateSessionError
          );
          return jsonResponse(
            origin,
            500,
            {
              success: false,
              error: "Failed to persist license key",
            },
            {
              allowedOrigins,
            }
          );
        }
      }
    }

    if (!licenseKey) {
      return jsonResponse(
        origin,
        202,
        {
          success: false,
          pending: true,
          error: "License key is still provisioning. Please retry shortly.",
        },
        {
          allowedOrigins,
        }
      );
    }

    if (licenseKey) {
      const { data: existingLicense, error: existingLicenseError } = await supabase
        .from("licenses")
        .select("status")
        .eq("license_key", licenseKey)
        .maybeSingle();

      if (existingLicenseError) {
        console.error(
          "[claim-license] failed to load existing license status",
          existingLicenseError
        );
        return jsonResponse(
          origin,
          500,
          {
            success: false,
            error: "Failed to resolve existing license state",
          },
          {
            allowedOrigins,
          }
        );
      }

      if (existingLicense?.status) {
        const existingStatus = mapSessionStatusToLicenseStatus(existingLicense.status);
        if (existingStatus === "refunded" || existingStatus === "revoked") {
          resolvedStatus = existingStatus;
        }
      }
    }

    const { error: upsertLicenseError } = await supabase.from("licenses").upsert(
      {
        license_key: licenseKey,
        email: session.email,
        status: resolvedStatus,
        lemon_license_key_id: lemonLicenseKeyId,
        lemon_order_id: lemonOrderId,
        order_identifier: session.order_identifier,
        last_seen_at: new Date().toISOString(),
      },
      { onConflict: "license_key" }
    );

    if (upsertLicenseError) {
      console.error("[claim-license] failed to upsert license", upsertLicenseError);
      return jsonResponse(
        origin,
        500,
        {
          success: false,
          error: "Failed to persist license state",
        },
        {
          allowedOrigins,
        }
      );
    }

    const { data: claimedSession, error: markClaimedError } = await supabase
      .from("purchase_sessions")
      .update({ claimed_at: new Date().toISOString() })
      .eq("id", session.id)
      .is("claimed_at", null)
      .select("id")
      .maybeSingle();

    if (markClaimedError) {
      console.error("[claim-license] failed to mark session as claimed", markClaimedError);
      return jsonResponse(
        origin,
        500,
        {
          success: false,
          error: "Failed to finalize claim",
        },
        {
          allowedOrigins,
        }
      );
    }

    if (!claimedSession) {
      return jsonResponse(
        origin,
        409,
        {
          success: false,
          error: CLAIM_TOKEN_ALREADY_USED_ERROR,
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
        license: {
          licenseKey,
          email: session.email,
          status: resolvedStatus,
          seats: 1,
        },
      },
      {
        allowedOrigins,
      }
    );
  } catch (error) {
    console.error("[claim-license] unexpected error", error);
    return jsonResponse(
      origin,
      500,
      {
        success: false,
        error: error instanceof Error ? error.message : "Unexpected claim error",
      },
      {
        allowedOrigins,
      }
    );
  }
});
