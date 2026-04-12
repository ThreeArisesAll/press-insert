import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.8';
import { hmacSha256Hex, sha256Hex, timingSafeEqualHex } from '../_shared/crypto.ts';
import { getCorsHeaders, jsonResponse } from '../_shared/http.ts';

interface LemonWebhookPayload {
  meta?: {
    event_name?: string;
    custom_data?: Record<string, unknown>;
  };
  data?: {
    id?: string;
    type?: string;
    attributes?: Record<string, unknown>;
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function readClaimToken(payload: LemonWebhookPayload): string | null {
  const fromMeta = toOptionalString(payload.meta?.custom_data?.['claim_token']);
  if (fromMeta) {
    return fromMeta;
  }

  const customData = payload.data?.attributes?.['custom_data'];
  const fromAttributes = isRecord(customData) ? toOptionalString(customData['claim_token']) : null;
  return fromAttributes;
}

function toOptionalString(value: unknown): string | null {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : null;
}

function toOptionalNumber(value: unknown): number | null {
  const numeric = Number(value);
  return Number.isFinite(numeric) ? numeric : null;
}

function mapLicenseStatus(status: string | null): 'active' | 'inactive' | 'refunded' | 'revoked' {
  const normalized = status?.toLowerCase() ?? '';
  if (normalized === 'refunded') return 'refunded';
  if (normalized === 'disabled' || normalized === 'expired') return 'revoked';
  if (normalized === 'inactive') return 'inactive';
  return 'active';
}

async function upsertLicenseForSession(params: {
  supabase: ReturnType<typeof createClient>;
  licenseKey: string;
  lemonLicenseKeyId: number | null;
  lemonOrderId: number | null;
  sessionOrderIdentifier: string | null;
  sessionEmail: string | null;
  status: 'active' | 'inactive' | 'refunded' | 'revoked';
}) {
  const { error } = await params.supabase.from('licenses').upsert(
    {
      license_key: params.licenseKey,
      lemon_license_key_id: params.lemonLicenseKeyId,
      lemon_order_id: params.lemonOrderId,
      order_identifier: params.sessionOrderIdentifier,
      email: params.sessionEmail,
      status: params.status,
      last_seen_at: new Date().toISOString(),
    },
    { onConflict: 'license_key' },
  );

  if (error) {
    throw error;
  }
}

async function processOrderCreated(
  supabase: ReturnType<typeof createClient>,
  payload: LemonWebhookPayload,
): Promise<void> {
  const attributes = payload.data?.attributes ?? {};
  const orderId = toOptionalNumber(payload.data?.id);
  const orderIdentifier =
    toOptionalString(attributes.identifier) ?? toOptionalString(attributes.order_number);
  const email =
    toOptionalString(attributes.user_email) ?? toOptionalString(attributes.customer_email);

  const claimToken = readClaimToken(payload);
  const claimTokenHash = claimToken ? await sha256Hex(claimToken) : null;

  if (claimTokenHash) {
    const { error } = await supabase.from('purchase_sessions').upsert(
      {
        claim_token_hash: claimTokenHash,
        claim_token_expires_at: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
        lemon_order_id: orderId,
        order_identifier: orderIdentifier,
        email,
        status: 'paid',
      },
      { onConflict: 'claim_token_hash' },
    );

    if (error) {
      throw error;
    }
    return;
  }

  if (orderId) {
    const { error } = await supabase
      .from('purchase_sessions')
      .update({
        order_identifier: orderIdentifier,
        email,
        status: 'paid',
      })
      .eq('lemon_order_id', orderId);

    if (error) {
      throw error;
    }
  }
}

async function processLicenseKeyEvent(
  supabase: ReturnType<typeof createClient>,
  payload: LemonWebhookPayload,
): Promise<void> {
  const attributes = payload.data?.attributes ?? {};
  const licenseKey = toOptionalString(attributes.key);
  if (!licenseKey) {
    return;
  }

  const lemonLicenseKeyId = toOptionalNumber(payload.data?.id);
  const lemonOrderId = toOptionalNumber(attributes.order_id);
  const status = mapLicenseStatus(toOptionalString(attributes.status));
  const claimToken = readClaimToken(payload);
  const claimTokenHash = claimToken ? await sha256Hex(claimToken) : null;

  let sessionRow: {
    email: string | null;
    order_identifier: string | null;
  } | null = null;

  if (claimTokenHash) {
    const { data, error } = await supabase
      .from('purchase_sessions')
      .update({
        license_key: licenseKey,
        lemon_license_key_id: lemonLicenseKeyId,
        lemon_order_id: lemonOrderId,
        status: status === 'active' ? 'active' : 'paid',
      })
      .eq('claim_token_hash', claimTokenHash)
      .select('email, order_identifier')
      .maybeSingle();

    if (error) {
      throw error;
    }

    sessionRow = data;
  }

  if (!sessionRow && lemonOrderId) {
    const { data, error } = await supabase
      .from('purchase_sessions')
      .update({
        license_key: licenseKey,
        lemon_license_key_id: lemonLicenseKeyId,
        status: status === 'active' ? 'active' : 'paid',
      })
      .eq('lemon_order_id', lemonOrderId)
      .select('email, order_identifier')
      .maybeSingle();

    if (error) {
      throw error;
    }

    sessionRow = data;
  }

  await upsertLicenseForSession({
    supabase,
    licenseKey,
    lemonLicenseKeyId,
    lemonOrderId,
    sessionOrderIdentifier: sessionRow?.order_identifier ?? null,
    sessionEmail: sessionRow?.email ?? null,
    status,
  });
}

async function processOrderRefunded(
  supabase: ReturnType<typeof createClient>,
  payload: LemonWebhookPayload,
): Promise<void> {
  const attributes = payload.data?.attributes ?? {};
  const orderId = toOptionalNumber(payload.data?.id) ?? toOptionalNumber(attributes.order_id);
  const orderIdentifier =
    toOptionalString(attributes.identifier) ?? toOptionalString(attributes.order_identifier);

  if (orderId) {
    const { error: sessionError } = await supabase
      .from('purchase_sessions')
      .update({ status: 'refunded' })
      .eq('lemon_order_id', orderId);

    if (sessionError) {
      throw sessionError;
    }

    const { error: licenseError } = await supabase
      .from('licenses')
      .update({ status: 'refunded' })
      .eq('lemon_order_id', orderId);

    if (licenseError) {
      throw licenseError;
    }
  }

  if (orderIdentifier) {
    const { error: sessionError } = await supabase
      .from('purchase_sessions')
      .update({ status: 'refunded' })
      .eq('order_identifier', orderIdentifier);

    if (sessionError) {
      throw sessionError;
    }

    const { error: licenseError } = await supabase
      .from('licenses')
      .update({ status: 'refunded' })
      .eq('order_identifier', orderIdentifier);

    if (licenseError) {
      throw licenseError;
    }
  }
}

async function processSubscriptionEvent(
  supabase: ReturnType<typeof createClient>,
  payload: LemonWebhookPayload,
): Promise<void> {
  const attributes = payload.data?.attributes ?? {};
  const orderId = toOptionalNumber(attributes.order_id);
  if (!orderId) {
    return;
  }

  const status = toOptionalString(attributes.status)?.toLowerCase() ?? '';
  const mapped = status === 'expired' || status === 'cancelled' || status === 'paused'
    ? 'revoked'
    : 'active';
  const sessionStatus = mapped === 'active' ? 'active' : 'revoked';

  const { error: sessionError } = await supabase
    .from('purchase_sessions')
    .update({ status: sessionStatus })
    .eq('lemon_order_id', orderId);

  if (sessionError) {
    throw sessionError;
  }

  const { error: licenseError } = await supabase
    .from('licenses')
    .update({ status: mapped })
    .eq('lemon_order_id', orderId);

  if (licenseError) {
    throw licenseError;
  }
}

Deno.serve(async (request: Request) => {
  const origin = request.headers.get('origin');

  if (request.method === 'OPTIONS') {
    return new Response('ok', {
      status: 200,
      headers: getCorsHeaders(origin),
    });
  }

  if (request.method !== 'POST') {
    return jsonResponse(origin, 405, { received: false, error: 'Method not allowed' });
  }

  try {
    const signature = request.headers.get('x-signature');
    const eventNameHeader = request.headers.get('x-event-name');
    const webhookSecret = Deno.env.get('LEMON_SQUEEZY_WEBHOOK_SECRET');

    if (!signature || !webhookSecret) {
      return jsonResponse(origin, 401, {
        received: false,
        error: 'Webhook signature verification failed',
      });
    }

    const rawBody = await request.text();
    const expectedSignature = await hmacSha256Hex(webhookSecret, rawBody);

    if (!timingSafeEqualHex(signature, expectedSignature)) {
      return jsonResponse(origin, 401, {
        received: false,
        error: 'Webhook signature mismatch',
      });
    }

    const payload = JSON.parse(rawBody) as LemonWebhookPayload;
    const eventName =
      eventNameHeader ?? payload.meta?.event_name ?? 'unknown_event';

    const supabase = createClient(
      Deno.env.get('SUPABASE_URL') ?? '',
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '',
    );

    const { data: existingEvent, error: existingEventError } = await supabase
      .from('webhook_events')
      .select('id')
      .eq('signature', signature)
      .maybeSingle();

    if (existingEventError) {
      console.error('[lemon-webhook] failed to query existing webhook event', existingEventError);
      return jsonResponse(origin, 500, {
        received: false,
        error: 'Failed to query webhook event',
      });
    }

    if (existingEvent?.id) {
      return jsonResponse(origin, 200, { received: true, duplicate: true });
    }

    switch (eventName) {
      case 'order_created':
        await processOrderCreated(supabase, payload);
        break;
      case 'license_key_created':
      case 'license_key_updated':
        await processLicenseKeyEvent(supabase, payload);
        break;
      case 'order_refunded':
        await processOrderRefunded(supabase, payload);
        break;
      case 'subscription_created':
      case 'subscription_updated':
      case 'subscription_cancelled':
      case 'subscription_resumed':
      case 'subscription_expired':
      case 'subscription_paused':
      case 'subscription_unpaused':
        await processSubscriptionEvent(supabase, payload);
        break;
      default:
        // Unhandled events are still persisted for audit.
        break;
    }

    const { error: insertEventError } = await supabase.from('webhook_events').insert({
      signature,
      event_name: eventName,
      resource_type: payload.data?.type ?? null,
      resource_id: payload.data?.id ?? null,
      payload,
    });

    if (insertEventError) {
      if (insertEventError.code === '23505') {
        return jsonResponse(origin, 200, { received: true, duplicate: true });
      }

      console.error('[lemon-webhook] failed to persist webhook event', insertEventError);
      return jsonResponse(origin, 500, {
        received: false,
        error: 'Failed to persist webhook event',
      });
    }

    return jsonResponse(origin, 200, { received: true });
  } catch (error) {
    console.error('[lemon-webhook] unexpected error', error);
    return jsonResponse(origin, 500, {
      received: false,
      error: error instanceof Error ? error.message : 'Unexpected webhook error',
    });
  }
});
