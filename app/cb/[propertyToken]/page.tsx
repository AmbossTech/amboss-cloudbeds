import { PayQr } from "@/app/ui/pay-qr";
import { getPublicProperty, isReservationId } from "@/src/lib/properties";

export const dynamic = "force-dynamic";

/** Front desk: type a reservation ID, then show or share its pay link and QR. */
export default async function DeskPage({
  params,
  searchParams,
}: {
  params: Promise<{ propertyToken: string }>;
  searchParams: Promise<{ reservation?: string }>;
}) {
  const property = await getPublicProperty((await params).propertyToken);
  if (!property) {
    return (
      <main className="shell">
        <h1>This page is not available</h1>
        <p className="lede">Check the link and try again.</p>
      </main>
    );
  }
  const query = await searchParams;
  const reservation = typeof query.reservation === "string" ? query.reservation.trim() : "";
  const valid = isReservationId(reservation);
  return (
    <main className="shell narrow">
      <p className="kicker">{property.paymentMethodName}</p>
      <h1>{property.name}</h1>
      <p className="lede">Enter a reservation ID to show its pay link. Funds settle directly to the hotel&apos;s own wallet.</p>
      <form className="card" action={`/cb/${property.token}`} method="get">
        <label htmlFor="reservation">Reservation ID</label>
        <input id="reservation" name="reservation" defaultValue={valid ? reservation : ""} required />
        <div className="actions">
          <button type="submit">Show pay link</button>
        </div>
      </form>
      {valid ? (
        <section className="card">
          <h2>Reservation {reservation}</h2>
          <PayQr path={`/cb/${property.token}/${reservation}`} />
        </section>
      ) : null}
    </main>
  );
}
