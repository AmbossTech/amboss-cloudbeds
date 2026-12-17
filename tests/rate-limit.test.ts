import assert from "node:assert/strict";
import test from "node:test";
import { bucketCount, clientIp, exhausted, hit, resetRateLimits, UNKNOWN_IP } from "../src/lib/rate-limit";

test("expired windows are pruned", () => {
  resetRateLimits();
  const start = 1_000_000;
  for (let i = 0; i < 500; i += 1) hit(`k${i}`, 5, 1_000, start);
  assert.equal(bucketCount(), 500);
  hit("later", 5, 1_000, start + 61_000);
  assert.equal(bucketCount(), 1);
});

test("the map is capped even when every window is live", () => {
  resetRateLimits();
  const now = 2_000_000;
  for (let i = 0; i < 10_050; i += 1) hit(`flood${i}`, 5, 600_000, now);
  assert.ok(bucketCount() <= 10_000);
  assert.equal(hit("flood10049", 1, 600_000, now), false);
});

test("hit counts and exhausted only peeks", () => {
  resetRateLimits();
  const now = 3_000_000;
  assert.equal(exhausted("a", 2, now), false);
  assert.equal(hit("a", 2, 1_000, now), true);
  assert.equal(hit("a", 2, 1_000, now), true);
  assert.equal(exhausted("a", 2, now), true);
  assert.equal(hit("a", 2, 1_000, now), false);
  assert.equal(exhausted("a", 2, now + 1_000), false);
  assert.equal(hit("a", 2, 1_000, now + 1_000), true);
});

test("clientIp ignores client-supplied X-Forwarded-For entries", () => {
  delete process.env.TRUSTED_IP_HEADER;
  delete process.env.TRUSTED_PROXY_HOPS;
  const ip = (xff: string | null, extra: Record<string, string> = {}) => {
    const headers = new Headers(extra);
    if (xff !== null) headers.set("x-forwarded-for", xff);
    return clientIp(headers);
  };
  assert.equal(ip("1.1.1.1, 203.0.113.9"), "203.0.113.9");
  assert.equal(ip("203.0.113.9"), "203.0.113.9");
  assert.equal(ip("2001:db8::1"), "2001:db8::1");
  assert.equal(ip(null), UNKNOWN_IP);
  assert.equal(ip("1.1.1.1, <script>"), UNKNOWN_IP);

  process.env.TRUSTED_PROXY_HOPS = "2";
  assert.equal(ip("1.1.1.1, 203.0.113.9, 10.0.0.2"), "203.0.113.9");
  assert.equal(ip("10.0.0.2"), "10.0.0.2");

  process.env.TRUSTED_IP_HEADER = "cf-connecting-ip";
  assert.equal(ip("1.1.1.1", { "cf-connecting-ip": "198.51.100.3" }), "198.51.100.3");
  assert.equal(ip("1.1.1.1"), UNKNOWN_IP);
  delete process.env.TRUSTED_IP_HEADER;
  delete process.env.TRUSTED_PROXY_HOPS;
});
