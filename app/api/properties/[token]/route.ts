import { json, requireAdmin } from "@/src/lib/admin-auth";
import { parsePropertyInput, updateProperty } from "@/src/lib/properties";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function PATCH(request: Request, context: { params: Promise<{ token: string }> }): Promise<Response> {
  const denied = requireAdmin(request, { mutate: true });
  if (denied) return denied;
  const { token } = await context.params;
  const input = parsePropertyInput(await request.json().catch(() => null), "update");
  if (typeof input === "string") return json({ error: input }, 400);
  const property = await updateProperty(token, input);
  return property ? json({ property }) : json({ error: "not found" }, 404);
}
