import { loadEnvConfig } from "@next/env";
import { defineConfig } from "prisma/config";

// Load .env.local in-process (never from the shell). See CLAUDE.md "Secrets rule".
loadEnvConfig(process.cwd(), false, { info: () => {}, error: console.error });

export default defineConfig({
  schema: "prisma/schema.prisma",
  datasource: {
    // Empty is fine for `prisma generate` (e.g. postinstall on a fresh clone).
    url: process.env.DATABASE_URL ?? "",
  },
});
