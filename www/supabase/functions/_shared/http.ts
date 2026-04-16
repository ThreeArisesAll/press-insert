export const DEFAULT_ALLOWED_HEADERS = [
  "authorization",
  "x-client-info",
  "apikey",
  "content-type",
  "x-signature",
  "x-event-name",
] as const;

export const DEFAULT_ALLOWED_METHODS = ["GET", "POST", "OPTIONS"] as const;

const CLIENT_IP_HEADER_NAMES = [
  "cf-connecting-ip",
  "fly-client-ip",
  "x-real-ip",
  "x-forwarded-for",
] as const;

interface CorsOptions {
  allowedHeaders?: readonly string[];
  allowedMethods?: readonly string[];
  allowedOrigins?: string[];
}

interface JsonResponseOptions extends CorsOptions {
  headers?: Record<string, string>;
}

export function normalizeOrigin(value: string | null | undefined): string | null {
  const trimmed = value?.trim();
  if (!trimmed) {
    return null;
  }

  try {
    return new URL(trimmed).origin;
  } catch {
    return null;
  }
}

export function parseAllowedOrigins(
  configuredOrigins: string | null | undefined,
  fallbackSiteUrl?: string | null
): string[] {
  const allowedOrigins = new Set<string>();

  const addOrigin = (value: string | null | undefined) => {
    const normalized = normalizeOrigin(value);
    if (normalized) {
      allowedOrigins.add(normalized);
    }
  };

  addOrigin(fallbackSiteUrl);

  for (const entry of (configuredOrigins ?? "").split(",")) {
    addOrigin(entry);
  }

  return Array.from(allowedOrigins);
}

export function isOriginAllowed(origin: string | null, allowedOrigins: string[]): boolean {
  const normalizedOrigin = normalizeOrigin(origin);
  return Boolean(normalizedOrigin && allowedOrigins.includes(normalizedOrigin));
}

export function getClientIp(request: Request): string | null {
  for (const headerName of CLIENT_IP_HEADER_NAMES) {
    const value = request.headers.get(headerName)?.trim();
    if (!value) {
      continue;
    }

    if (headerName === "x-forwarded-for") {
      const firstForwardedIp = value.split(",")[0]?.trim();
      if (firstForwardedIp) {
        return firstForwardedIp;
      }
      continue;
    }

    return value;
  }

  return null;
}

export function getUserAgent(request: Request): string | null {
  return request.headers.get("user-agent")?.trim() ?? null;
}

export function buildRequestFingerprintSource(
  scope: string,
  request: Request,
  extraParts: Array<string | null | undefined> = []
): string {
  const parts = [
    scope,
    getClientIp(request) ?? "unknown-ip",
    normalizeOrigin(request.headers.get("origin")) ?? "unknown-origin",
    getUserAgent(request) ?? "unknown-user-agent",
    ...extraParts.map((part) => part?.trim() || "empty"),
  ];

  return parts.join("|");
}

export function getCorsHeaders(
  origin: string | null,
  options: CorsOptions = {}
): Record<string, string> {
  const {
    allowedHeaders = DEFAULT_ALLOWED_HEADERS,
    allowedMethods = DEFAULT_ALLOWED_METHODS,
    allowedOrigins,
  } = options;

  const normalizedOrigin =
    allowedOrigins && isOriginAllowed(origin, allowedOrigins) ? normalizeOrigin(origin) : null;

  return {
    ...(normalizedOrigin ? { "Access-Control-Allow-Origin": normalizedOrigin } : {}),
    "Access-Control-Allow-Headers": allowedHeaders.join(", "),
    "Access-Control-Allow-Methods": allowedMethods.join(","),
    "Access-Control-Max-Age": "86400",
    Vary: "Origin",
  };
}

export function requireAllowedOrigin(
  request: Request,
  allowedOrigins: string[]
): { origin: string | null; response?: Response } {
  const origin = request.headers.get("origin");
  if (isOriginAllowed(origin, allowedOrigins)) {
    return {
      origin: normalizeOrigin(origin),
    };
  }

  return {
    origin: normalizeOrigin(origin),
    response: jsonResponse(
      origin,
      403,
      {
        success: false,
        error: "Origin not allowed",
      },
      {
        allowedOrigins,
      }
    ),
  };
}

export function corsPreflightResponse(origin: string | null, allowedOrigins: string[]): Response {
  if (!isOriginAllowed(origin, allowedOrigins)) {
    return jsonResponse(
      origin,
      403,
      {
        success: false,
        error: "Origin not allowed",
      },
      {
        allowedOrigins,
      }
    );
  }

  return new Response("ok", {
    status: 200,
    headers: getCorsHeaders(origin, { allowedOrigins }),
  });
}

export function jsonResponse(
  origin: string | null,
  status: number,
  body: Record<string, unknown>,
  options: JsonResponseOptions = {}
): Response {
  const { headers = {}, ...corsOptions } = options;

  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      ...getCorsHeaders(origin, corsOptions),
      ...headers,
    },
  });
}
