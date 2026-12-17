import { checkoutDescription, createReceive, getWalletAsset, walletAccepts } from "./amboss";
import { getReservation } from "./cloudbeds";
import { guestPage, htmlResponse } from "./html";
import { log } from "./log";
import { decideCharge, formatCents, parseOverride } from "./money";
import { getProperty, isPropertyToken, isReservationId, touchProperty } from "./properties";
import { hit, UNKNOWN_IP } from "./rate-limit";

/** Pay links opened per minute by one visitor for one property, and by everyone for one property. */
export const PAY_LIMIT_PER_VISITOR = 20;
export const PAY_LIMIT_PER_PROPERTY = 300;

/**
 * One answer for every reason a link cannot be paid: unknown property, unknown or
 * settled reservation, an amount outside the open balance, or an unusable wallet.
 * The page never says which, so a link cannot be used to learn a reservation's state.
 */
function notPayable(): Response {
  return htmlResponse(
    guestPage({
      title: "Payment link",
      heading: "This payment link is not currently payable",
      lede: "Please contact the hotel.",
    }),
    404,
  );
}

function unavailable(): Response {
  return htmlResponse(
    guestPage({
      title: "Payment link",
      heading: "Checkout is temporarily unavailable",
      lede: "Reopen this link in a moment, or contact the hotel.",
    }),
    503,
  );
}

/** `GET /cb/:propertyToken/:reservationId` — reads the live balance and redirects to a fresh Amboss checkout. */
export async function payLink(input: {
  propertyToken: string;
  reservationId: string;
  amount: string | null;
  visitor: string;
}): Promise<Response> {
  if (!isPropertyToken(input.propertyToken) || !isReservationId(input.reservationId)) return notPayable();
  const allowed =
    (input.visitor === UNKNOWN_IP || hit(`pay:${input.visitor}:${input.propertyToken}`, PAY_LIMIT_PER_VISITOR, 60_000)) &&
    hit(`pay:${input.propertyToken}`, PAY_LIMIT_PER_PROPERTY, 60_000);
  if (!allowed) {
    return htmlResponse(guestPage({ title: "Payment link", heading: "Please wait a moment", lede: "Try this link again shortly." }), 429);
  }
  const property = await getProperty(input.propertyToken);
  const override = parseOverride(input.amount);
  if (!property || override === "invalid") return notPayable();

  let decision;
  try {
    const money = await getReservation(property.secrets.cloudbedsApiKey, property.cloudbedsPropertyId, input.reservationId);
    decision = decideCharge(money, override);
  } catch {
    log("reservation_unreadable", { propertyId: property.cloudbedsPropertyId });
    return notPayable();
  }
  if (decision.type !== "charge") return notPayable();

  try {
    const asset = await getWalletAsset(property.secrets.ambossApiKey, property.ambossWalletId);
    if (!walletAccepts(asset, property.currency)) {
      log("wallet_unsupported", { propertyId: property.cloudbedsPropertyId, asset: asset.symbol, currency: property.currency });
      return notPayable();
    }
    const checkout = await createReceive({
      apiKey: property.secrets.ambossApiKey,
      walletId: property.ambossWalletId,
      asset,
      description: checkoutDescription(input.reservationId, property.currency, formatCents(decision.cents, true)),
      metadata: {
        propertyToken: property.token,
        reservationId: input.reservationId,
        propertyId: property.cloudbedsPropertyId,
        originalAmount: formatCents(decision.cents),
        originalCurrency: property.currency,
        chargeKind: decision.kind,
      },
      successUrl: property.successUrl,
      returnUrl: property.returnUrl,
      styleId: property.styleId,
    });
    await touchProperty(property.token);
    return new Response(null, { status: 302, headers: { location: checkout.url, "cache-control": "no-store" } });
  } catch {
    log("checkout_failed", { propertyId: property.cloudbedsPropertyId });
    return unavailable();
  }
}
