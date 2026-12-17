import { createCipheriv, createDecipheriv, createHash, randomBytes, timingSafeEqual } from "node:crypto";

/** AES-256-GCM key derived from `CREDENTIALS_ENCRYPTION_KEY`. Rotating that value makes saved credentials unreadable. */
function key(): Buffer {
  const secret = process.env.CREDENTIALS_ENCRYPTION_KEY?.trim() ?? "";
  if (secret.length < 16) {
    throw new Error("CREDENTIALS_ENCRYPTION_KEY is not set (use at least 32 random bytes, e.g. `openssl rand -base64 32`)");
  }
  return createHash("sha256").update(secret, "utf8").digest();
}

/** Ciphertext is base64(ciphertext || 16-byte GCM tag); the 12-byte IV is stored beside it. */
export function encryptString(plaintext: string): { ciphertext: string; iv: string } {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key(), iv);
  const body = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  return { ciphertext: Buffer.concat([body, cipher.getAuthTag()]).toString("base64"), iv: iv.toString("base64") };
}

export function decryptString(ciphertext: string, iv: string): string {
  const packed = Buffer.from(ciphertext, "base64");
  if (packed.length < 16) throw new Error("ciphertext is truncated");
  const decipher = createDecipheriv("aes-256-gcm", key(), Buffer.from(iv, "base64"));
  decipher.setAuthTag(packed.subarray(packed.length - 16));
  return Buffer.concat([decipher.update(packed.subarray(0, packed.length - 16)), decipher.final()]).toString("utf8");
}

export function timingSafeEqualString(left: string, right: string): boolean {
  const a = createHash("sha256").update(left).digest();
  const b = createHash("sha256").update(right).digest();
  return timingSafeEqual(a, b) && left.length === right.length;
}
