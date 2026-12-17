import { json, requireAdmin } from "@/src/lib/admin-auth";
import { listPaymentMethods, methodIsPresent, postCustomPaymentMethod } from "@/src/lib/cloudbeds";
import { getProperty } from "@/src/lib/properties";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Creates the "Cash App / Bitcoin / Stablecoins" custom payment method in Cloudbeds, unless it is already there. */
export async function POST(request: Request, context: { params: Promise<{ token: string }> }): Promise<Response> {
  const denied = requireAdmin(request, { mutate: true });
  if (denied) return denied;
  const property = await getProperty((await context.params).token);
  if (!property) return json({ error: "not found" }, 404);
  const { cloudbedsApiKey } = property.secrets;
  const { cloudbedsPropertyId: propertyId, paymentMethodType: type, paymentMethodName: name } = property;
  try {
    if (!methodIsPresent(await listPaymentMethods(cloudbedsApiKey, propertyId), type, name)) {
      await postCustomPaymentMethod(cloudbedsApiKey, propertyId, type, name);
    }
    const methodFound = methodIsPresent(await listPaymentMethods(cloudbedsApiKey, propertyId), type, name);
    return json({ ok: true, methodFound });
  } catch (error) {
    return json({ ok: false, error: error instanceof Error ? error.message : "could not create method" }, 502);
  }
}
