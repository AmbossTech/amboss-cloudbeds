import { adminConfigured, clearSessionCookie, json, sameOriginBlock, sessionCookie, tokenMatches } from "@/src/lib/admin-auth";
import { clientIp, hit, UNKNOWN_IP } from "@/src/lib/rate-limit";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Exchanges `CONNECTOR_ADMIN_TOKEN` for a 12-hour HttpOnly session cookie. */
export async function POST(request: Request): Promise<Response> {
  const blocked = sameOriginBlock(request);
  if (blocked) return blocked;
  if (!adminConfigured()) return json({ error: "Set CONNECTOR_ADMIN_TOKEN to enable the admin page" }, 503);
  const ip = clientIp(request.headers);
  if (ip !== UNKNOWN_IP && !hit(`login:${ip}`, 10, 10 * 60_000)) return json({ error: "too many attempts" }, 429);
  let token = "";
  try {
    const body = (await request.json()) as { token?: unknown };
    token = typeof body.token === "string" ? body.token.trim() : "";
  } catch {
    return json({ error: "invalid body" }, 400);
  }
  if (!tokenMatches(token)) return json({ error: "unauthorized" }, 401);
  return json({ ok: true }, 200, { "set-cookie": sessionCookie(request) });
}

export async function DELETE(request: Request): Promise<Response> {
  const blocked = sameOriginBlock(request);
  if (blocked) return blocked;
  return json({ ok: true }, 200, { "set-cookie": clearSessionCookie(request) });
}
