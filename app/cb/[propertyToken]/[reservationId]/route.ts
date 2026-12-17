import { scheduleKeepAlive } from "@/src/lib/keepalive";
import { payLink } from "@/src/lib/pay";
import { clientIp } from "@/src/lib/rate-limit";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(
  request: Request,
  context: { params: Promise<{ propertyToken: string; reservationId: string }> },
): Promise<Response> {
  scheduleKeepAlive();
  const { propertyToken, reservationId } = await context.params;
  return payLink({
    propertyToken,
    reservationId,
    amount: new URL(request.url).searchParams.get("amount"),
    visitor: clientIp(request.headers),
  });
}
