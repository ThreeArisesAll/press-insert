import { createClient, type SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2.49.8";
import { sha256Hex } from "./crypto.ts";
import {
  buildRequestFingerprintSource,
  getUserAgent,
  jsonResponse,
  parseAllowedOrigins,
} from "./http.ts";

interface RateLimitOptions {
  allowedOrigins: string[];
  maxRequests: number;
  request: Request;
  scope: string;
  supabase: SupabaseClient;
  windowSeconds: number;
  extraFingerprintParts?: Array<string | null | undefined>;
}

interface RateLimitRecord {
  allowed: boolean;
  request_count: number;
  retry_after_seconds: number;
  window_started_at: string;
}

interface RateLimitDecision {
  fingerprintHash: string;
  requestCount?: number;
  response?: Response;
}

export function getAllowedWebOrigins(): string[] {
  return parseAllowedOrigins(Deno.env.get("ALLOWED_WEB_ORIGINS"), Deno.env.get("SITE_URL"));
}

export function createServiceRoleClient(): SupabaseClient {
  return createClient(
    Deno.env.get("SUPABASE_URL") ?? "",
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? ""
  );
}

export async function enforceRateLimit(options: RateLimitOptions): Promise<RateLimitDecision> {
  const {
    allowedOrigins,
    maxRequests,
    request,
    scope,
    supabase,
    windowSeconds,
    extraFingerprintParts = [],
  } = options;

  const origin = request.headers.get("origin");
  const userAgent = getUserAgent(request);
  const fingerprintSource = buildRequestFingerprintSource(scope, request, extraFingerprintParts);
  const fingerprintHash = await sha256Hex(fingerprintSource);

  const { data, error } = await supabase.rpc("consume_edge_rate_limit", {
    p_scope: scope,
    p_fingerprint_hash: fingerprintHash,
    p_window_seconds: windowSeconds,
    p_max_requests: maxRequests,
    p_origin: origin,
    p_user_agent: userAgent,
  });

  if (error) {
    console.error(`[${scope}] failed to consume edge rate limit`, error);
    return {
      fingerprintHash,
      response: jsonResponse(
        origin,
        500,
        {
          success: false,
          error: "Failed to evaluate request policy",
        },
        {
          allowedOrigins,
        }
      ),
    };
  }

  const record = Array.isArray(data)
    ? (data[0] as RateLimitRecord | undefined)
    : (data as RateLimitRecord | undefined);

  if (!record?.allowed) {
    const retryAfterSeconds = Math.max(1, record?.retry_after_seconds ?? windowSeconds);
    return {
      fingerprintHash,
      requestCount: record?.request_count,
      response: jsonResponse(
        origin,
        429,
        {
          success: false,
          error: "Too many requests. Please retry shortly.",
        },
        {
          allowedOrigins,
          headers: {
            "Retry-After": String(retryAfterSeconds),
          },
        }
      ),
    };
  }

  return {
    fingerprintHash,
    requestCount: record.request_count,
  };
}
