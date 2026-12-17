import { json, requireAdmin } from "@/src/lib/admin-auth";
import { getWalletAsset, walletAccepts } from "@/src/lib/amboss";
import { getHotelDetails, listPaymentMethods, methodIsPresent } from "@/src/lib/cloudbeds";
import { getProperty, touchProperty } from "@/src/lib/properties";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Reads the hotel and its payment methods from Cloudbeds, and the wallet asset from Amboss. */
export async function POST(request: Request, context: { params: Promise<{ token: string }> }): Promise<Response> {
  const denied = requireAdmin(request, { mutate: true });
  if (denied) return denied;
  const property = await getProperty((await context.params).token);
  if (!property) return json({ error: "not found" }, 404);
  try {
    const { cloudbedsApiKey, ambossApiKey } = property.secrets;
    const [hotel, methods, asset] = await Promise.all([
      getHotelDetails(cloudbedsApiKey, property.cloudbedsPropertyId),
      listPaymentMethods(cloudbedsApiKey, property.cloudbedsPropertyId),
      getWalletAsset(ambossApiKey, property.ambossWalletId),
    ]);
    await touchProperty(property.token);
    return json({
      ok: true,
      hotelName: hotel.name,
      currency: hotel.currency,
      methodFound: methodIsPresent(methods, property.paymentMethodType, property.paymentMethodName),
      walletAsset: asset.symbol,
      walletAccepts: walletAccepts(asset, property.currency),
    });
  } catch (error) {
    return json({ ok: false, error: error instanceof Error ? error.message : "connection failed" }, 502);
  }
}
