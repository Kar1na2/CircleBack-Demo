/**
 * Loads `.env.local` into this process. Import it FIRST in every script, before anything that reads
 * process.env at import time (the Prisma client does). Keys are never exported to the shell.
 */
import { loadEnvConfig } from "@next/env";

loadEnvConfig(process.cwd(), false, { info: () => {}, error: console.error });
