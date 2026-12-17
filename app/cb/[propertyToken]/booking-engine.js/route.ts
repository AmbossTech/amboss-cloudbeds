import { bookingEngineScript } from "@/src/lib/booking-engine";
import { getPublicProperty } from "@/src/lib/properties";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(_request: Request, context: { params: Promise<{ propertyToken: string }> }): Promise<Response> {
  const property = await getPublicProperty((await context.params).propertyToken);
  if (!property) return new Response("not found", { status: 404 });
  const body = bookingEngineScript({
    token: property.token,
    methodName: property.paymentMethodName,
    methodType: property.paymentMethodType,
  });
  return new Response(body, {
    headers: { "content-type": "application/javascript; charset=utf-8", "cache-control": "public, max-age=300" },
  });
}
