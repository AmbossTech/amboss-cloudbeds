import { json, requireAdmin } from "@/src/lib/admin-auth";
import { retryPayment } from "@/src/lib/reconcile";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Posts a paid Amboss transaction to Cloudbeds again after an earlier post failed. */
export async function POST(request: Request, context: { params: Promise<{ txId: string }> }): Promise<Response> {
  const denied = requireAdmin(request, { mutate: true });
  if (denied) return denied;
  const { txId } = await context.params;
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(txId)) return json({ error: "not found" }, 404);
  const result = await retryPayment(txId);
  return json({ outcome: result.outcome }, result.http);
}
