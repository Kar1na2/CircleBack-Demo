import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { signBody, verifySignature } from "@/lib/circleback/signature";

const SECRET = "test-secret-not-a-real-one";
const body = readFileSync("fixtures/payloads/mtg_sales_ledgerline.json");
const signature = signBody(body, SECRET);

describe("verifySignature", () => {
  it("uses hex HMAC-SHA256 (RFC test vector)", () => {
    const msg = Buffer.from("The quick brown fox jumps over the lazy dog");
    expect(signBody(msg, "key")).toBe("f7bc83f430538424b13298e6aa6fb143ef4d59a14946175997479dbc2d1a3cd8");
  });

  it("accepts a valid signature over the exact bytes", () => {
    expect(verifySignature(body, signature, SECRET)).toBe(true);
    expect(verifySignature(body, ` ${signature.toUpperCase()} `, SECRET)).toBe(true);
  });

  it("rejects a tampered body", () => {
    const tampered = Buffer.from(body);
    tampered[tampered.indexOf("Eighteen")] = "N".charCodeAt(0);
    expect(verifySignature(tampered, signature, SECRET)).toBe(false);
    // Re-serialized JSON is different bytes, so it must not verify either.
    const reserialized = Buffer.from(JSON.stringify(JSON.parse(body.toString("utf8"))));
    expect(verifySignature(reserialized, signature, SECRET)).toBe(false);
  });

  it("rejects the wrong secret", () => {
    expect(verifySignature(body, signature, "some-other-secret")).toBe(false);
    expect(verifySignature(body, signature, "")).toBe(false);
  });

  it("rejects a missing header", () => {
    expect(verifySignature(body, null, SECRET)).toBe(false);
    expect(verifySignature(body, "", SECRET)).toBe(false);
  });

  it("rejects malformed headers and length mismatches without throwing", () => {
    for (const header of [
      "not-hex",
      signature.slice(0, -1), // odd length
      `${signature}0`, // trailing nibble: Buffer.from(hex) would silently drop it
      `${signature}00`, // too long
      signature.slice(0, 32), // too short
      `sha256=${signature}`,
    ]) {
      expect(() => verifySignature(body, header, SECRET)).not.toThrow();
      expect(verifySignature(body, header, SECRET)).toBe(false);
    }
  });
});
