/**
 * pnpm seed: replays every fixture payload against the running app the way Circleback would.
 * Each file's exact bytes are signed (hex HMAC-SHA256, X-Signature) and POSTed twice; the second
 * delivery must come back as a duplicate.
 */
import { loadEnvConfig } from "@next/env";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { signBody } from "@/lib/circleback/signature";

loadEnvConfig(process.cwd());

const PAYLOAD_DIR = path.join(process.cwd(), "fixtures", "payloads");
const responseSchema = z.object({
  status: z.string().optional(),
  error: z.string().optional(),
  reason: z.string().optional(),
});

async function main(): Promise<number> {
  const secret = process.env.CIRCLEBACK_SIGNING_SECRET;
  if (!secret) {
    console.error("CIRCLEBACK_SIGNING_SECRET is not set. Add it to .env.local (see .env.example).");
    return 1;
  }
  const baseUrl = (process.env.APP_BASE_URL || "http://localhost:3000").replace(/\/+$/, "");
  const url = `${baseUrl}/api/webhooks/circleback`;

  const files = (await readdir(PAYLOAD_DIR)).filter((f) => f.endsWith(".json")).sort();
  let failures = 0;

  for (const file of files) {
    const body = await readFile(path.join(PAYLOAD_DIR, file));
    const signature = signBody(body, secret);

    for (const attempt of [1, 2] as const) {
      let res: Response;
      try {
        res = await fetch(url, {
          method: "POST",
          headers: { "content-type": "application/json", "x-signature": signature },
          body: new Uint8Array(body),
        });
      } catch {
        console.error(`Could not reach ${url}. Is \`pnpm dev\` running?`);
        return 1;
      }
      const parsed = responseSchema.safeParse(await res.json().catch(() => null));
      const result = parsed.success ? parsed.data : {};
      const outcome = result.status ?? result.error ?? "?";

      const ok = res.status === 200 && (attempt === 1 ? outcome === "stored" || outcome === "duplicate" : outcome === "duplicate");
      if (!ok) failures++;
      console.log(
        `${ok ? "ok  " : "FAIL"} ${file} delivery ${attempt}: ${res.status} ${outcome}${result.reason ? ` (${result.reason})` : ""}`,
      );
    }
  }

  console.log(failures ? `\n${failures} unexpected response(s).` : `\nSeeded ${files.length} meetings (each sent twice).`);
  return failures ? 1 : 0;
}

main().then(
  (code) => process.exit(code),
  (err: unknown) => {
    console.error(err);
    process.exit(1);
  },
);
