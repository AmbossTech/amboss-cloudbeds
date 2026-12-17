import { after } from "next/server";
import { getHotelDetails } from "./cloudbeds";
import { log } from "./log";
import { getProperty, idlePropertyTokens, touchProperty } from "./properties";

/**
 * Cloudbeds self-service API keys expire after 30 days without use. Any property
 * idle for 7 days gets one lightweight `getHotelDetails` read.
 */
export async function runKeepAlive(): Promise<{ checked: number; refreshed: number }> {
  const tokens = await idlePropertyTokens();
  let refreshed = 0;
  for (const token of tokens) {
    const property = await getProperty(token);
    if (!property) continue;
    try {
      await getHotelDetails(property.secrets.cloudbedsApiKey, property.cloudbedsPropertyId);
      await touchProperty(token);
      refreshed += 1;
    } catch {
      log("keepalive_failed", { propertyId: property.cloudbedsPropertyId });
    }
  }
  return { checked: tokens.length, refreshed };
}

const EVERY_MS = 12 * 60 * 60 * 1000;
let lastRun = 0;

/**
 * Runs the keep-alive at most every 12 hours per server, after the current response
 * is sent. Traffic drives it, so it also works on serverless hosts; an external cron
 * calling `POST /api/keepalive` covers months with no traffic at all.
 */
export function scheduleKeepAlive(): void {
  if (process.env.NODE_ENV === "test" || Date.now() - lastRun < EVERY_MS) return;
  lastRun = Date.now();
  const task = () => runKeepAlive().then(
    () => undefined,
    () => log("keepalive_failed", {}),
  );
  try {
    after(task);
  } catch {
    void task();
  }
}
