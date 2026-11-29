/**
 * True in the static GitHub Pages build (`pnpm build:static`). next.config inlines NEXT_PUBLIC_STATIC_DEMO at build
 * time, so client and server code see the same constant and the dead branch is dropped from each bundle.
 */
export const STATIC_DEMO = process.env.NEXT_PUBLIC_STATIC_DEMO === "1";
