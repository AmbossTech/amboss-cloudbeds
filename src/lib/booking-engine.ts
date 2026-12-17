/** Booking Engine option ids use dashes; Cloudbeds method codes use underscores. */
export const optionIdFor = (methodType: string) => methodType.toLowerCase().replaceAll("_", "-");

/**
 * Booking Engine Plus script for one property. It registers the custom payment option
 * and, once the booking is created, sends the guest to that reservation's pay link.
 */
export function bookingEngineScript(input: { token: string; methodName: string; methodType: string }): string {
  return `/* ${input.methodName.replaceAll("*/", "")} — Booking Engine Plus.
   Uses the Bank Transfer slot. Works on the hosted Booking Engine, not Immersive Experience 2.0. */
(function () {
  var script = document.currentScript;
  var origin = script && script.src ? new URL(script.src).origin : window.location.origin;
  var token = ${JSON.stringify(input.token)};
  var optionId = ${JSON.stringify(optionIdFor(input.methodType))};
  window.addEventListener("on-booking-engine-ready", function (event) {
    var eventSystem = event.detail && event.detail.eventSystem;
    if (!eventSystem) return;
    eventSystem.dispatchEvent("custom-payment-option-change", {
      id: optionId,
      name: ${JSON.stringify(input.methodName)},
      instructions: "Pay with Cash App, Bitcoin, or stablecoins. You will continue to a hosted checkout. Funds settle directly to the hotel's own wallet."
    });
    eventSystem.addEventListener("reservation-created", function (data) {
      if (!data || data.custom_payment_method !== optionId || !data.booking_id) return;
      window.location.href = origin + "/cb/" + encodeURIComponent(token) + "/" + encodeURIComponent(String(data.booking_id));
    });
  });
})();
`;
}
