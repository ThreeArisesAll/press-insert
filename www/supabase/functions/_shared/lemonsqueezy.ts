export const LEMON_API_BASE_URL = "https://api.lemonsqueezy.com/v1";

export interface LemonCheckoutCreateResult {
  id: string;
  url: string;
}

export interface LemonLicenseKey {
  id: number;
  key: string;
  status: string | null;
  orderId: number | null;
}

interface LemonLicenseKeyApiItem {
  id?: unknown;
  attributes?: {
    key?: unknown;
    status?: unknown;
    order_id?: unknown;
  } | null;
}

function mustGetEnv(name: string): string {
  const value = Deno.env.get(name);
  if (!value) {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return value;
}

export function getLemonApiKey(): string {
  return mustGetEnv("LEMON_SQUEEZY_API_KEY");
}

async function lemonFetch(path: string, init: RequestInit = {}): Promise<Response> {
  const response = await fetch(`${LEMON_API_BASE_URL}${path}`, {
    ...init,
    headers: {
      Accept: "application/vnd.api+json",
      "Content-Type": "application/vnd.api+json",
      Authorization: `Bearer ${getLemonApiKey()}`,
      ...(init.headers ?? {}),
    },
  });

  return response;
}

export async function createCheckout(params: {
  storeId: number;
  variantId: number;
  redirectUrl: string;
  email?: string;
  custom: Record<string, string>;
}): Promise<LemonCheckoutCreateResult> {
  const body = {
    data: {
      type: "checkouts",
      attributes: {
        checkout_data: {
          email: params.email,
          custom: params.custom,
        },
        product_options: {
          redirect_url: params.redirectUrl,
        },
      },
      relationships: {
        store: {
          data: { type: "stores", id: String(params.storeId) },
        },
        variant: {
          data: { type: "variants", id: String(params.variantId) },
        },
      },
    },
  };

  const response = await lemonFetch("/checkouts", {
    method: "POST",
    body: JSON.stringify(body),
  });

  const responseBody = await response.json();
  if (!response.ok) {
    throw new Error(responseBody?.errors?.[0]?.detail ?? "Failed to create Lemon checkout");
  }

  const checkoutId = responseBody?.data?.id;
  const checkoutUrl = responseBody?.data?.attributes?.url;

  if (!checkoutId || !checkoutUrl) {
    throw new Error("Lemon checkout response is missing checkout id or url");
  }

  return {
    id: checkoutId,
    url: checkoutUrl,
  };
}

export async function listLicenseKeysByOrderId(orderId: number): Promise<LemonLicenseKey[]> {
  const search = new URLSearchParams({
    "filter[order_id]": String(orderId),
    page: "1",
    "page[size]": "25",
  });

  const response = await lemonFetch(`/license-keys?${search.toString()}`, {
    method: "GET",
    headers: {
      "Content-Type": "application/json",
    },
  });

  const body = await response.json();
  if (!response.ok) {
    throw new Error(body?.errors?.[0]?.detail ?? "Failed to list Lemon license keys");
  }

  const items = Array.isArray(body?.data) ? body.data : [];
  return items
    .map((item: LemonLicenseKeyApiItem) => {
      const id = Number(item?.id);
      const key = item?.attributes?.key;
      if (!Number.isFinite(id) || typeof key !== "string" || key.length === 0) {
        return null;
      }

      const orderIdValue = item?.attributes?.order_id;
      return {
        id,
        key,
        status: typeof item?.attributes?.status === "string" ? item.attributes.status : null,
        orderId: Number.isFinite(Number(orderIdValue)) ? Number(orderIdValue) : null,
      } satisfies LemonLicenseKey;
    })
    .filter((item: LemonLicenseKey | null): item is LemonLicenseKey => item !== null);
}
