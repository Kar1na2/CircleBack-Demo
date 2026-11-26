import { handleCirclebackDelivery } from "@/lib/server/webhook";

/**
 * Circleback automation → "Send webhook request".
 * Reads the raw bytes so the HMAC is verified on exactly what was signed.
 */
export async function POST(request: Request): Promise<Response> {
  const rawBody = Buffer.from(await request.arrayBuffer());
  try {
    const result = await handleCirclebackDelivery(rawBody, request.headers.get("x-signature"));
    return Response.json(result.body, { status: result.status });
  } catch (err) {
    // Non-2xx makes Circleback retry, which is what we want for a transient failure (e.g. DB down).
    console.error("[webhook] unhandled error", err);
    return Response.json({ error: "internal error" }, { status: 500 });
  }
}
