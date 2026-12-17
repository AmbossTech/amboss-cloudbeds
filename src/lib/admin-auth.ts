import { createHmac } from "node:crypto";
import { timingSafeEqualString } from "./crypto";

const COOKIE = "connector_admin";
const SESSION_SECONDS = 60 * 60 * 12;
/** Browser calls that change state send this header; a cross-site form cannot. */
export const ADMIN_REQUEST_HEADER = "x-admin-request";

function adminToken(): string {
  return process.env.CONNECTOR_ADMIN_TOKEN?.trim() ?? "";
}

export const adminConfigured = () => adminToken().length > 0;

export function tokenMatches(presented: string): boolean {
  const token = adminToken();
  return Boolean(token && presented) && timingSafeEqualString(token, presented);
}

function sign(token: string, exp: string): string {
  return createHmac("sha256", token).update(`v1.${exp}`).digest("base64url");
}

/** Whether a `Cookie` header carries an unexpired session signed with the current admin token. */
export function hasAdminSession(cookieHeader: string | null): boolean {
  const token = adminToken();
  const raw = readCookie(cookieHeader, COOKIE);
  if (!token || !raw) return false;
  const [version, exp, sig] = raw.split(".");
  if (version !== "v1" || !exp || !sig || !/^\d+$/.test(exp)) return false;
  if (Number(exp) < Math.floor(Date.now() / 1000)) return false;
  return timingSafeEqualString(sig, sign(token, exp));
}

export function sessionCookie(request: Request): string {
  const exp = String(Math.floor(Date.now() / 1000) + SESSION_SECONDS);
  return [`${COOKIE}=v1.${exp}.${sign(adminToken(), exp)}`, ...cookieFlags(request), `Max-Age=${SESSION_SECONDS}`].join("; ");
}

export function clearSessionCookie(request: Request): string {
  return [`${COOKIE}=`, ...cookieFlags(request), "Max-Age=0"].join("; ");
}

function cookieFlags(request: Request): string[] {
  const host = new URL(request.url).hostname;
  const localDev = process.env.NODE_ENV !== "production" && (host === "localhost" || host === "127.0.0.1");
  return ["HttpOnly", "Path=/", "SameSite=Strict", ...(localDev ? [] : ["Secure"])];
}

/**
 * Admin access is `Authorization: Bearer <CONNECTOR_ADMIN_TOKEN>` (scripts, cron) or
 * the session cookie set by the unlock form. Cookie requests that change state must
 * be same-origin and carry `x-admin-request: 1`. Returns a response to send back when
 * access is refused, otherwise `null`.
 */
export function requireAdmin(request: Request, options: { mutate: boolean }): Response | null {
  if (!adminConfigured()) return json({ error: "Set CONNECTOR_ADMIN_TOKEN to enable the admin API" }, 503);
  const bearer = request.headers.get("authorization")?.match(/^Bearer\s+(.+)$/i)?.[1]?.trim();
  if (bearer) return tokenMatches(bearer) ? null : json({ error: "unauthorized" }, 401);
  if (!hasAdminSession(request.headers.get("cookie"))) return json({ error: "unauthorized" }, 401);
  return options.mutate ? sameOriginBlock(request) : null;
}

export function sameOriginBlock(request: Request): Response | null {
  const site = request.headers.get("sec-fetch-site");
  if (site && site !== "same-origin" && site !== "none") return json({ error: "cross-site request blocked" }, 403);
  if (request.headers.get(ADMIN_REQUEST_HEADER) !== "1") return json({ error: `${ADMIN_REQUEST_HEADER} header required` }, 403);
  return null;
}

function readCookie(header: string | null, name: string): string | null {
  for (const part of header?.split(";") ?? []) {
    const [key, ...rest] = part.trim().split("=");
    if (key === name) return rest.join("=");
  }
  return null;
}

export function json(body: unknown, status = 200, extra?: HeadersInit): Response {
  const headers = new Headers(extra);
  headers.set("content-type", "application/json; charset=utf-8");
  headers.set("cache-control", "private, no-store");
  return new Response(JSON.stringify(body), { status, headers });
}
