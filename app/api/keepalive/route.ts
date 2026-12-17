import { json, requireAdmin } from "@/src/lib/admin-auth";
import { runKeepAlive } from "@/src/lib/keepalive";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** For an external cron: `curl -X POST -H "Authorization: Bearer $CONNECTOR_ADMIN_TOKEN" …/api/keepalive`. */
export async function POST(request: Request): Promise<Response> {
  const denied = requireAdmin(request, { mutate: true });
  if (denied) return denied;
  return json(await runKeepAlive());
}
