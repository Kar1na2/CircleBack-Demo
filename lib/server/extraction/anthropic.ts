import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { EXTRACTION_SYSTEM_PROMPT, buildExtractionUserPrompt } from "@/lib/server/prompts/extraction";
import type { ExtractionInput } from "./input";
import { llmOutputSchema, type LlmOutput } from "./llm-output";

export const DEFAULT_MODEL = "claude-sonnet-5-5";

export function configuredModel(): string {
  return process.env.ANTHROPIC_MODEL?.trim() || DEFAULT_MODEL;
}

export function hasApiKey(): boolean {
  return Boolean(process.env.ANTHROPIC_API_KEY?.trim());
}

/** The LLM call failed or returned something unusable. Callers stop and report; nothing is faked. */
export class ExtractionLlmError extends Error {}

export interface LlmResult {
  output: LlmOutput;
  /** The model that actually served the request, as reported by the API. */
  servedModel: string;
  usage: { inputTokens: number; outputTokens: number };
}

/**
 * One extraction call. Temperature is not sent: API version 2026-10-21 (what this SDK sends) rejects
 * sampling parameters on every model. Determinism comes from the cache instead: the same input is
 * extracted once and then always served from the DB or the committed fixture.
 * No fallback model: a refusal or a truncated answer is an error to report, not something to route around.
 */
export async function callExtractionModel(input: ExtractionInput, model: string): Promise<LlmResult> {
  const apiKey = process.env.ANTHROPIC_API_KEY?.trim();
  if (!apiKey) throw new ExtractionLlmError("ANTHROPIC_API_KEY is not set in .env.local");

  const client = new Anthropic({ apiKey });
  let message;
  try {
    message = await client.messages
      .stream({
        model,
        max_tokens: 32000,
        system: EXTRACTION_SYSTEM_PROMPT,
        messages: [{ role: "user", content: buildExtractionUserPrompt(input) }],
        output_config: { effort: "high", format: zodOutputFormat(llmOutputSchema) },
      })
      .finalMessage();
  } catch (err) {
    if (err instanceof Anthropic.AuthenticationError) throw new ExtractionLlmError("the Anthropic API rejected the key (401)");
    if (err instanceof Anthropic.RateLimitError) throw new ExtractionLlmError("rate limited by the Anthropic API (429)");
    if (err instanceof Anthropic.APIError) {
      throw new ExtractionLlmError(`Anthropic API error ${err.status ?? "?"}: ${err.message}`);
    }
    throw new ExtractionLlmError(`LLM call failed: ${err instanceof Error ? err.message : String(err)}`);
  }

  if (message.stop_reason === "refusal") {
    const category = message.stop_details?.category ?? "unspecified";
    throw new ExtractionLlmError(`the model declined the request (refusal, category: ${category})`);
  }
  if (message.stop_reason === "max_tokens") {
    throw new ExtractionLlmError("the model hit max_tokens before finishing the extraction");
  }
  if (!message.parsed_output) {
    throw new ExtractionLlmError(`no structured output in the response (stop_reason: ${message.stop_reason})`);
  }

  return {
    output: message.parsed_output,
    servedModel: message.model,
    usage: { inputTokens: message.usage.input_tokens, outputTokens: message.usage.output_tokens },
  };
}
