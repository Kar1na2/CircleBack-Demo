// Vitest runs outside React Server Components, where the real "server-only" package throws.
// Tests may import lib/server/** modules; this empty stand-in lets them.
export {};
