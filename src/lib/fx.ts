import { http } from "./http";
import { log } from "./log";

const CACHE_MS = 60_000;
const cache = new Map<string, { price: string; at: number }>();

export function clearFxCache(): void {
  cache.clear();
}

/** Live BTC price in `currency` from Coinbase, falling back to CoinGecko. Cached for 60 seconds. */
export async function btcSpot(currency: string): Promise<string> {
  const code = currency.toUpperCase();
  if (!/^[A-Z]{3}$/.test(code)) throw new Error("currency is not a 3-letter code");
  const hit = cache.get(code);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.price;
  for (const provider of [coinbase, coinGecko]) {
    try {
      const price = await provider(code);
      if (/^\d+(\.\d+)?$/.test(price) && Number(price) > 0) {
        cache.set(code, { price, at: Date.now() });
        return price;
      }
    } catch {
      // Try the next provider.
    }
  }
  log("fx_unavailable", { currency: code });
  throw new Error("live exchange rate is unavailable");
}

async function coinbase(currency: string): Promise<string> {
  const response = await http(`https://api.coinbase.com/v2/prices/BTC-${currency}/spot`, { headers: { accept: "application/json" } });
  if (!response.ok) throw new Error("coinbase");
  const body = (await response.json()) as { data?: { amount?: string } };
  return String(body.data?.amount ?? "");
}

async function coinGecko(currency: string): Promise<string> {
  const vs = currency.toLowerCase();
  const response = await http(`https://api.coingecko.com/api/v3/simple/price?ids=bitcoin&vs_currencies=${vs}`, {
    headers: { accept: "application/json" },
  });
  if (!response.ok) throw new Error("coingecko");
  const body = (await response.json()) as { bitcoin?: Record<string, number | string> };
  return String(body.bitcoin?.[vs] ?? "");
}
