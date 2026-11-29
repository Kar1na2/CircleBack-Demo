/**
 * pnpm demo:reset
 * Puts every proposal back to "proposed" so a recording can be retaken. With the app running it calls
 * POST /api/demo/reset, which also expires the cached pages. Without it, it updates the database directly
 * (a fresh server start has no page cache).
 */
import "./lib/env";
import { prisma } from "@/lib/server/db";
import { resetOutbox } from "@/lib/server/proposals";

const BASE = (process.env.APP_BASE_URL ?? "http://localhost:3000").replace(/\/$/, "");

async function main(): Promise<number> {
  const res = await fetch(`${BASE}/api/demo/reset`, { method: "POST" }).catch(() => null);
  if (res) {
    const body: unknown = await res.json().catch(() => null);
    if (!res.ok) {
      console.error(`POST /api/demo/reset → ${res.status} ${JSON.stringify(body)}`);
      return 1;
    }
    console.log(`Reset through the running app (${BASE}): ${JSON.stringify(body)}`);
    return 0;
  }
  const { reset } = await resetOutbox();
  console.log(`App not running at ${BASE}; reset the database directly: ${reset} outbox items → proposed`);
  return 0;
}

main()
  .then(async (code) => {
    await prisma.$disconnect();
    process.exit(code);
  })
  .catch(async (err: unknown) => {
    console.error(err instanceof Error ? err.message : err);
    await prisma.$disconnect();
    process.exit(1);
  });
