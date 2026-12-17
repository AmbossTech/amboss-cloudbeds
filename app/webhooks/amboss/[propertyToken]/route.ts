import { scheduleKeepAlive } from "@/src/lib/keepalive";
import { log } from "@/src/lib/log";
import { getProperty, isPropertyToken } from "@/src/lib/properties";
import { clientIp, exhausted, hit, UNKNOWN_IP } from "@/src/lib/rate-limit";
import { handleAmbossEvent } from "@/src/lib/reconcile";
import { verifyWebhook, WEBHOOK_INVALID_LIMIT_PER_IP, WEBHOOK_LIMIT_PER_PROPERTY } from "@/src/lib/webhook";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const MAX_BODY_BYTES = 64 * 1024;
const SIGNATURE_RE = /^[0-9a-f]{64}$/i;

function text(body: string, status: number): Response {
  return new Response(body, { status, headers: { "cache-control": "no-store" } });
}

/**
 * `POST /webhooks/amboss/:propertyToken` — signed Amboss deliveries for one property.
 *
 * Failed attempts are counted per caller. A caller over the limit has its unsigned
 * requests refused before any database work and its bad signatures answered with
 * 429, but a correctly signed request is never refused by that count, so forged
 * traffic cannot lock Amboss out even when both share a proxy address.
 */
export async function POST(request: Request, context: { params: Promise<{ propertyToken: string }> }): Promise<Response> {
  scheduleKeepAlive();
  const ip = clientIp(request.headers);
  const invalidKey = ip === UNKNOWN_IP ? null : `wh-invalid:${ip}`;
  const throttled = invalidKey !== null && exhausted(invalidKey, WEBHOOK_INVALID_LIMIT_PER_IP);
  const invalid = (body: string, status: number) => {
    if (invalidKey) hit(invalidKey, WEBHOOK_INVALID_LIMIT_PER_IP, 60_000);
    return throttled ? text("slow down", 429) : text(body, status);
  };

  const { propertyToken } = await context.params;
  const signature = request.headers.get("x-webhook-signature") ?? "";
  if (throttled && !SIGNATURE_RE.test(signature)) return invalid("invalid signature", 401);
  if (Number(request.headers.get("content-length") ?? 0) > MAX_BODY_BYTES) return invalid("payload too large", 413);
  const property = isPropertyToken(propertyToken) ? await getProperty(propertyToken) : null;
  if (!property) return invalid("not found", 404);
  const raw = await request.text();
  if (Buffer.byteLength(raw) > MAX_BODY_BYTES) return invalid("payload too large", 413);
  const verified = verifyWebhook({
    secret: property.secrets.ambossWebhookSecret,
    signature: signature || null,
    timestamp: request.headers.get("x-webhook-timestamp"),
    rawBody: raw,
  });
  if (!verified.ok) {
    log("webhook_unverified", { propertyId: property.cloudbedsPropertyId, status: verified.status });
    return invalid(verified.reason, verified.status);
  }

  if (!hit(`wh:${property.token}`, WEBHOOK_LIMIT_PER_PROPERTY, 60_000)) return text("slow down", 429);
  const result = await handleAmbossEvent(property, verified.event);
  return text(result.outcome, result.http);
}
