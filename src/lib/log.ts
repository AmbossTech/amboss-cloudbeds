const EMAIL = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
const PHONE = /\+\d[\d ().-]{7,}\d/g;
const SENSITIVE_KEY = /email|phone|guest|first_?name|last_?name|api[_-]?key|secret|authorization|ciphertext|password|token/i;

const recent: string[] = [];

/** Removes email- and phone-shaped text, such as a guest contact echoed in an upstream error. */
export function scrub(value: string): string {
  return value.replace(EMAIL, "[redacted]").replace(PHONE, "[redacted]");
}

function redact(value: unknown, key?: string): unknown {
  if (key && SENSITIVE_KEY.test(key)) return "[redacted]";
  if (typeof value === "string") return scrub(value);
  if (Array.isArray(value)) return value.map((item) => redact(item));
  if (typeof value === "object" && value !== null) {
    return Object.fromEntries(Object.entries(value).map(([childKey, child]) => [childKey, redact(child, childKey)]));
  }
  return value;
}

/** One JSON line per event. Contact details and secret-shaped fields never reach the log. */
export function log(event: string, fields: Record<string, unknown> = {}): void {
  const line = JSON.stringify({ event, ...(redact(fields) as Record<string, unknown>) });
  recent.push(line);
  if (recent.length > 200) recent.shift();
  if (process.env.NODE_ENV !== "test") console.info(line);
}

export function recentLogs(): readonly string[] {
  return recent;
}

export function clearLogs(): void {
  recent.length = 0;
}
