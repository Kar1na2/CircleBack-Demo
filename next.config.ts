import type { NextConfig } from "next";

/**
 * Two build targets from one codebase:
 * - The full app (default): Postgres, the webhook, the LLM cache chain, API routes, Cache Components and
 *   Partial Prefetching. Routes are the plain `page.tsx` / `layout.tsx` / `route.ts` files.
 * - The static demo (`pnpm build:static`, STATIC_DEMO=1): a static export for GitHub Pages with no server,
 *   database or key. Only `*.static.tsx` files are routes (pageExtensions), so the API routes and the Prisma-backed
 *   pages aren't part of it at all. Data comes from lib/data/fixture-source.ts at build time.
 */
const isStatic = process.env.STATIC_DEMO === "1";
const basePath = isStatic ? (process.env.PAGES_BASE_PATH ?? "").replace(/\/$/, "") : "";

const turbopack: NextConfig["turbopack"] = {
  rules: {
    "*.css": {
      loaders: ["@tailwindcss/turbopack"],
      as: "*.css",
    },
  },
};

const nextConfig: NextConfig = isStatic
  ? {
      output: "export",
      distDir: "out", // with output: "export", distDir is the exported site (the full app's .next is untouched)
      pageExtensions: ["static.tsx", "static.ts"],
      basePath: basePath || undefined,
      assetPrefix: basePath || undefined,
      trailingSlash: true,
      images: { unoptimized: true },
      env: { NEXT_PUBLIC_STATIC_DEMO: "1" },
      turbopack,
    }
  : {
      cacheComponents: true,
      partialPrefetching: true,
      env: { NEXT_PUBLIC_STATIC_DEMO: "0" },
      turbopack,
    };

export default nextConfig;
