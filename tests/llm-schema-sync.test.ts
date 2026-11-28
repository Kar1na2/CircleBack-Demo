import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { llmCandidates, llmOutputSchema } from "@/lib/server/extraction/llm-output";
import {
  commitmentDraftSchema,
  concernDraftSchema,
  coverageDraftSchema,
  decisionDraftSchema,
  questionDraftSchema,
  signalDraftSchema,
  SIGNAL_TYPES,
} from "@/lib/signals/schema";

/**
 * The model is sent a deliberately loose JSON Schema (lib/server/extraction/llm-output.ts); the validator
 * then applies the strict signal schema (lib/signals/schema.ts). These checks keep the two in sync: same
 * types, same fields, same nullability, same enums, same evidence shape. Lengths and cross-field rules are
 * intentionally only in the strict schema.
 */

type Json = Record<string, unknown>;

/** The JSON Schema actually sent as output_config.format. */
const sent = zodOutputFormat(llmOutputSchema).schema as Json;

const LIST_KEY = {
  commitment: "commitments",
  decision: "decisions",
  question: "questions",
  concern: "concerns",
  coverage: "coverage",
} as const satisfies Record<(typeof SIGNAL_TYPES)[number], string>;

const DRAFTS = {
  commitment: commitmentDraftSchema,
  decision: decisionDraftSchema,
  question: questionDraftSchema,
  concern: concernDraftSchema,
  coverage: coverageDraftSchema,
} as const;

/** A comparable description of one JSON Schema property: base type, nullable, enum values, item shape. */
interface Shape {
  type: string;
  nullable: boolean;
  enum?: string[];
  items?: Shape | Record<string, Shape>;
}

/** Follows a local `$ref` ("#/$defs/x" or "#/definitions/x") into the schema it was taken from. */
function deref(s: Json, root: Json): Json {
  if (typeof s.$ref !== "string") return s;
  const [, bucket, name] = s.$ref.split("/");
  const target = (root[bucket] as Record<string, Json> | undefined)?.[name];
  if (!target) throw new Error(`unresolved $ref ${s.$ref}`);
  return deref(target, root);
}

let ROOT: Json = {};

function variants(raw: Json): Json[] {
  const s = deref(raw, ROOT);
  const union = (s.anyOf ?? s.oneOf) as Json[] | undefined;
  if (union) return union.flatMap(variants);
  if (Array.isArray(s.type)) return s.type.map((t) => ({ ...s, type: t }));
  return [s];
}

function shapeOf(s: Json): Shape {
  const vs = variants(s);
  const nullable = vs.some((v) => v.type === "null" || (Array.isArray(v.enum) && v.enum.includes(null)));
  const real = vs.filter((v) => v.type !== "null");
  if (real.length !== 1) throw new Error(`expected one non-null variant, got ${JSON.stringify(s)}`);
  const v = real[0];
  const values = (v.enum as unknown[] | undefined)?.filter((x): x is string => typeof x === "string");
  const shape: Shape = { type: String(v.type ?? (values ? "string" : "?")), nullable };
  if (values) shape.enum = [...values].sort();
  if (v.type === "array") shape.items = itemShape(v.items as Json);
  return shape;
}

function itemShape(raw: Json): Shape | Record<string, Shape> {
  const s = deref(raw, ROOT);
  return s.type === "object" ? propertiesOf(s) : shapeOf(s);
}

function propertiesOf(raw: Json): Record<string, Shape> {
  const s = deref(raw, ROOT);
  const props = s.properties as Record<string, Json>;
  return Object.fromEntries(Object.entries(props).map(([k, v]) => [k, shapeOf(v)]));
}

function sentItem(type: keyof typeof LIST_KEY): Json {
  const list = (sent.properties as Record<string, Json>)[LIST_KEY[type]];
  expect(list.type).toBe("array");
  return list.items as Json;
}

function strictItem(type: keyof typeof DRAFTS): Json {
  return z.toJSONSchema(DRAFTS[type], { io: "input" }) as Json;
}

describe("LLM output JSON Schema ↔ signal schema", () => {
  it("has one list per signal type and nothing else", () => {
    expect(Object.keys(sent.properties as Json).sort()).toEqual(Object.values(LIST_KEY).sort());
    expect((sent.required as string[]).sort()).toEqual(Object.values(LIST_KEY).sort());
    expect(signalDraftSchema.options.map((o) => o.shape.type.value).sort()).toEqual([...SIGNAL_TYPES].sort());
  });

  it.each(SIGNAL_TYPES)("%s: same fields, nullability, enums and evidence shape", (type) => {
    ROOT = sent;
    const llm = deref(sentItem(type), sent);
    const llmShape = propertiesOf(llm);
    const strict = strictItem(type);
    ROOT = strict;
    const { type: discriminator, ...strictShape } = propertiesOf(strict);
    expect(discriminator.enum ?? [(strict.properties as Record<string, Json>).type.const]).toEqual([type]);
    expect(llmShape).toEqual(strictShape);

    // Structured outputs need every field required; the strict schema requires them all too.
    expect((llm.required as string[]).sort()).toEqual(Object.keys(llmShape).sort());
    expect((strict.required as string[]).filter((k) => k !== "type").sort()).toEqual(Object.keys(llmShape).sort());
  });

  const sample = {
    commitments: [
      {
        owner: "maya-chen",
        beneficiary: "tom-alvarez",
        action: "Send security questionnaire",
        summary: "Maya will send the security questionnaire.",
        due: "2026-11-19",
        strength: "firm",
        condition: null,
        evidence: [{ segment: 3, quote: "send over our security questionnaire" }],
      },
    ],
    decisions: [
      {
        decidedBy: ["dana-ruiz"],
        status: "conditional",
        condition: "Full-beta activation numbers",
        summary: "Q1 headcount waits on activation numbers.",
        evidence: [{ segment: 4, quote: "before we commit Q1 headcount" }],
      },
    ],
    questions: [
      {
        askedBy: "tom-alvarez",
        directedTo: "maya-chen",
        status: "deferred",
        summary: "Tom asked about NetSuite.",
        evidence: [{ segment: 5, quote: "Does it integrate with NetSuite?" }],
        answerEvidence: [{ segment: 6, quote: "let me confirm with our solutions team" }],
      },
    ],
    concerns: [
      {
        raisedBy: "tom-alvarez",
        topic: "competition",
        status: "open",
        summary: "Tom mentioned another vendor.",
        evidence: [{ segment: 7, quote: "also talking to Brightspend" }],
        resolutionEvidence: [],
      },
    ],
    coverage: [{ rubricKey: "ownership", summary: "Riley described the migration.", evidence: [{ segment: 8, quote: "I owned the billing migration" }] }],
  };

  it("round-trips: a valid model output flattens into candidates the strict schema accepts", () => {
    const candidates = llmCandidates(llmOutputSchema.parse(sample));
    expect(candidates.map((c) => c.type)).toEqual([...SIGNAL_TYPES]);
    for (const c of candidates) expect(signalDraftSchema.safeParse(c).error).toBeUndefined();
  });
});
