import { json, requireAdmin } from "@/src/lib/admin-auth";
import { createProperty, parsePropertyInput } from "@/src/lib/properties";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(request: Request): Promise<Response> {
  const denied = requireAdmin(request, { mutate: true });
  if (denied) return denied;
  const input = parsePropertyInput(await request.json().catch(() => null), "create");
  if (typeof input === "string") return json({ error: input }, 400);
  return json({ property: await createProperty(input) }, 201);
}
