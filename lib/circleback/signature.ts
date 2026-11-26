import { createHmac, timingSafeEqual } from "node:crypto";

/** Hex HMAC-SHA256 of the exact request bytes, as Circleback sends in `X-Signature`. */
export function signBody(rawBody: Uint8Array, secret: string): string {
  return createHmac("sha256", secret).update(rawBody).digest("hex");
}

/**
 * Verifies `X-Signature` against the raw body. Must run on the raw bytes, before any JSON parsing.
 * Returns false (never throws) on a missing header, an empty secret, non-hex input or a length mismatch.
 */
export function verifySignature(rawBody: Buffer, header: string | null, secret: string): boolean {
  try {
    if (!header || !secret) return false;
    const provided = header.trim().toLowerCase();
    if (!/^[0-9a-f]+$/.test(provided)) return false;

    const expectedHex = signBody(rawBody, secret);
    // Compare hex lengths first: Buffer.from(hex) silently drops a trailing odd nibble.
    if (provided.length !== expectedHex.length) return false;

    return timingSafeEqual(Buffer.from(provided, "hex"), Buffer.from(expectedHex, "hex"));
  } catch {
    return false;
  }
}
