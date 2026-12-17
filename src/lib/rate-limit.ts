/**
 * Fixed-window counters held in memory, per server instance. Expired windows are
 * swept lazily and the map is capped, so a flood of distinct keys cannot grow it
 * without bound.
 */
const MAX_KEYS = 10_000;
const SWEEP_EVERY_MS = 60_000;

type Bucket = { count: number; reset: number };
const buckets = new Map<string, Bucket>();
let nextSweep = 0;

function sweep(now: number): void {
  for (const [key, bucket] of buckets) {
    if (bucket.reset <= now) buckets.delete(key);
  }
  nextSweep = now + SWEEP_EVERY_MS;
}

/** Counts one hit against `key`. Returns false once the window holds more than `limit` hits. */
export function hit(key: string, limit: number, windowMs: number, now = Date.now()): boolean {
  if (now >= nextSweep) sweep(now);
  const bucket = buckets.get(key);
  if (bucket && bucket.reset > now) {
    bucket.count += 1;
    return bucket.count <= limit;
  }
  if (!bucket && buckets.size >= MAX_KEYS) {
    sweep(now);
    // Still full of live windows: drop the oldest key, which frees the most stale counter.
    const oldest = buckets.keys().next().value;
    if (buckets.size >= MAX_KEYS && oldest !== undefined) buckets.delete(oldest);
  }
  buckets.delete(key);
  buckets.set(key, { count: 1, reset: now + windowMs });
  return true;
}

/** True when `key` has already used up `limit` hits in its current window. Does not count a hit. */
export function exhausted(key: string, limit: number, now = Date.now()): boolean {
  const bucket = buckets.get(key);
  return bucket !== undefined && bucket.reset > now && bucket.count >= limit;
}

export function bucketCount(): number {
  return buckets.size;
}

export function resetRateLimits(): void {
  buckets.clear();
  nextSweep = 0;
}

const IP_RE = /^[0-9A-Fa-f:.]{2,45}$/;

/** Returned by `clientIp` when no trustworthy address is available. Callers skip per-caller limits for it. */
export const UNKNOWN_IP = "unknown";

/**
 * The caller's address as seen by the proxy in front of this app.
 *
 * Proxies append the peer they received the request from to `X-Forwarded-For`, so
 * only the rightmost entries are trustworthy; anything to the left is whatever the
 * client sent. `TRUSTED_PROXY_HOPS` (default 1) is how many proxies sit in front of
 * the app. A platform that sets its own client-IP header can name it in
 * `TRUSTED_IP_HEADER` instead (for example `cf-connecting-ip` or `x-real-ip`).
 */
export function clientIp(headers: Headers): string {
  const named = process.env.TRUSTED_IP_HEADER?.trim().toLowerCase();
  if (named) return cleanIp(headers.get(named)?.split(",")[0]);
  const hops = Number.parseInt(process.env.TRUSTED_PROXY_HOPS ?? "1", 10);
  const chain = (headers.get("x-forwarded-for") ?? "")
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean);
  if (!Number.isFinite(hops) || hops < 1 || chain.length === 0) return UNKNOWN_IP;
  return cleanIp(chain[Math.max(chain.length - hops, 0)]);
}

function cleanIp(value: string | undefined): string {
  const trimmed = value?.trim() ?? "";
  return IP_RE.test(trimmed) ? trimmed : UNKNOWN_IP;
}
