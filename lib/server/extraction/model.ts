import "server-only";

/**
 * The model name (part of every cache key). Kept apart from anthropic.ts so that code which only needs the name,
 * such as the static fixture source, never imports a module that reads the API key.
 */
export const DEFAULT_MODEL = "claude-sonnet-5-5";

export function configuredModel(): string {
  return process.env.ANTHROPIC_MODEL?.trim() || DEFAULT_MODEL;
}
