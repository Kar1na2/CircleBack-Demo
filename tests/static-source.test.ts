import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { signBody } from "@/lib/circleback/signature";
import { fixtureSource } from "@/lib/data/fixture-source";
import { resolveViewer } from "@/lib/perspectives/meeting";
import { proposeActions } from "@/lib/perspectives/proposals";
import { isExternalView } from "@/lib/perspectives/types";
import type { ContextResult } from "@/lib/server/context";
import { loadMeetingContext } from "@/lib/server/context";
import { processDelivery, type DeliveryLog, type DeliveryStore } from "@/lib/server/webhook-core";
import { fixtureCompare, fixtureMeetingData, fixtureView, MEETING_IDS, readFixture, VIEWERS } from "./helpers";

/** The static demo's data source (lib/data/fixture-source.ts) and the webhook core it shares with the full app. */

beforeAll(() => {
  vi.spyOn(console, "info").mockImplementation(() => {}); // the webhook core logs one line per delivery
});

const ok = <T,>(r: { ok: true; data: T } | { ok: false; status: number; body: { error: string } }): T => {
  if (!r.ok) throw new Error(`${r.status} ${r.body.error}`);
  return r.data;
};

describe("FixtureSource serves exactly what the full app's projections produce", () => {
  it("lists the three meetings in date order, attendees in payload order", async () => {
    const { meetings } = ok(await fixtureSource.listMeetings());
    expect(meetings.map((m) => m.id)).toEqual(["mtg_sales_ledgerline", "mtg_review_copperleaf", "mtg_interview_tidewater"]);
    expect(meetings[1].attendees.map((a) => a.id)).toEqual(["priya-nair", "dana-ruiz", "marcus-webb"]);
  });

  it.each(VIEWERS)("%s / %s: the view equals the fixture-built view", async (m, a) => {
    expect(ok(await fixtureSource.getView(m, a))).toEqual(fixtureView(m, a));
  });

  it.each(MEETING_IDS)("%s: the compare equals the fixture-built compare, with computed deliveries", async (m) => {
    const c = ok(await fixtureSource.getCompare(m));
    const { deliveries, ...rest } = c;
    const { deliveries: none, ...expected } = fixtureCompare(m);
    expect(none).toEqual([]);
    expect(rest).toEqual(expected);
    // Two deliveries of the signed fixture body through the webhook core: stored, then deduped.
    expect(deliveries.map((d) => [d.signatureValid, d.duplicate, d.responseStatus, d.note])).toEqual([
      [true, false, 200, null],
      [true, true, 200, "duplicate delivery ignored"],
    ]);
  });

  it.each(VIEWERS)("%s / %s: proposals are the pure proposals, drafts from fixtures/drafts", async (m, a) => {
    const list = ok(await fixtureSource.getProposals(m, a));
    const data = fixtureMeetingData(m);
    const viewer = resolveViewer(data, a);
    if (viewer.side === "external") {
      expect(list.proposals).toEqual([]);
      return;
    }
    expect(list.proposals.map((p) => p.key)).toEqual(proposeActions(data, viewer).map((p) => p.key));
    for (const p of list.proposals) {
      expect(p.status).toBe("proposed");
      expect(p.id).toBe(p.key); // no database row: the key identifies it, and approvals are kept in the browser
      if (p.kind === "email_draft") {
        const draft = readFixture("drafts", `${m}--${a}--${p.recipient.id}.json`) as { subject: string; body: string };
        expect(p.content).toMatchObject({ subject: draft.subject, body: draft.body });
      }
    }
  });

  it("refuses unknown meetings and attendees like the API (404), never guessing", async () => {
    expect(await fixtureSource.getView("mtg_nope", "tom-alvarez")).toMatchObject({ ok: false, status: 404 });
    expect(await fixtureSource.getView("mtg_sales_ledgerline", "nobody")).toMatchObject({ ok: false, status: 404 });
    expect(await fixtureSource.getCompare("../etc")).toMatchObject({ ok: false, status: 404 });
  });

  it("exports one view per attendee with a role and one compare per meeting", async () => {
    const params = await fixtureSource.staticParams();
    expect(params.meetings).toHaveLength(3);
    expect(params.views.map((v) => `${v.id}/${v.attendeeId}`).sort()).toEqual(VIEWERS.map(([m, a]) => `${m}/${a}`).sort());
    for (const v of params.views) expect(isExternalView(ok(await fixtureSource.getView(v.id, v.attendeeId)))).toBeDefined();
  });
});

describe("webhook core (shared by the full app's Postgres store and the demo's memory store)", () => {
  class Store implements DeliveryStore {
    meetings = new Set<string>();
    log: DeliveryLog[] = [];
    context: (id: string) => Promise<ContextResult> = loadMeetingContext;
    async hasMeeting(id: string) {
      return this.meetings.has(id);
    }
    loadContext(id: string) {
      return this.context(id);
    }
    async storeMeeting(r: { meeting: { id: string } }, _raw: unknown, d: DeliveryLog) {
      if (this.meetings.has(r.meeting.id)) return "duplicate" as const;
      this.meetings.add(r.meeting.id);
      this.log.push(d);
      return "stored" as const;
    }
    async logDelivery(d: DeliveryLog) {
      this.log.push(d);
    }
  }
  const body = readFileSync(path.join("fixtures", "payloads", "mtg_sales_ledgerline.json"));
  const secret = "test-secret";

  it("stores a validly signed delivery, then dedupes the retry", async () => {
    const store = new Store();
    expect((await processDelivery(body, signBody(body, secret), secret, store)).body).toMatchObject({ status: "stored" });
    expect((await processDelivery(body, signBody(body, secret), secret, store)).body).toMatchObject({ status: "duplicate" });
    expect(store.log.map((d) => [d.responseStatus, d.duplicate])).toEqual([
      [200, false],
      [200, true],
    ]);
  });

  it("rejects before parsing: no secret 500, missing or wrong signature 401", async () => {
    const store = new Store();
    expect((await processDelivery(body, signBody(body, secret), "", store)).status).toBe(500);
    expect((await processDelivery(body, null, secret, store)).status).toBe(401);
    expect((await processDelivery(body, signBody(body, "other"), secret, store)).status).toBe(401);
    const tampered = Buffer.from(body.toString("utf8").replace("Ledgerline", "Ledgerlime"));
    expect((await processDelivery(tampered, signBody(body, secret), secret, store)).status).toBe(401);
    expect(store.meetings.size).toBe(0);
    expect(store.log.map((d) => d.signatureValid)).toEqual([false, false, false, false]);
  });

  it("400 for non-JSON or a schema mismatch, 422 without meeting context, 500 when storage fails", async () => {
    const store = new Store();
    const notJson = Buffer.from("not json");
    expect((await processDelivery(notJson, signBody(notJson, secret), secret, store)).status).toBe(400);
    const wrong = Buffer.from(JSON.stringify({ id: "x" }));
    expect((await processDelivery(wrong, signBody(wrong, secret), secret, store)).status).toBe(400);
    store.context = async () => ({ ok: false, reason: "no context" });
    expect((await processDelivery(body, signBody(body, secret), secret, store)).status).toBe(422);
    const failing = new Store();
    failing.storeMeeting = async () => {
      throw new Error("db down");
    };
    vi.spyOn(console, "error").mockImplementationOnce(() => {});
    expect((await processDelivery(body, signBody(body, secret), secret, failing)).status).toBe(500);
  });
});

/**
 * The static build must never reach the database client, the LLM SDK, the API layer or a secret. Walks the import
 * graph (type imports included) from every static route file and from the fixture source.
 */
describe("static build import graph", () => {
  const ROOT = process.cwd();
  const resolveImport = (from: string, spec: string): string | null => {
    const base = spec.startsWith("@/") ? path.join(ROOT, spec.slice(2)) : spec.startsWith(".") ? path.resolve(path.dirname(from), spec) : null;
    if (!base) return null;
    for (const c of [base, `${base}.ts`, `${base}.tsx`, path.join(base, "index.ts"), path.join(base, "index.tsx")]) {
      if (existsSync(c) && !readdirSafe(c)) return c;
    }
    throw new Error(`cannot resolve ${spec} from ${path.relative(ROOT, from)}`);
  };
  const readdirSafe = (p: string) => {
    try {
      readdirSync(p);
      return true;
    } catch {
      return false;
    }
  };
  function walk(entries: string[]) {
    const files = new Set<string>();
    const packages = new Set<string>();
    const queue = [...entries];
    while (queue.length) {
      const f = queue.pop()!;
      if (files.has(f)) continue;
      files.add(f);
      if (!/\.(ts|tsx)$/.test(f)) continue;
      const src = readFileSync(f, "utf8");
      const specs = [...src.matchAll(/(?:import|export)\s[^"';]*?from\s+["']([^"']+)["']|import\s*\(\s*["']([^"']+)["']\s*\)|import\s+["']([^"']+)["']/g)].map(
        (m) => m[1] ?? m[2] ?? m[3],
      );
      for (const spec of specs) {
        const resolved = resolveImport(f, spec);
        if (resolved) queue.push(resolved);
        else packages.add(spec);
      }
    }
    return { files: [...files].map((f) => path.relative(ROOT, f)), packages: [...packages] };
  }
  const staticRoutes = (dir: string): string[] =>
    readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
      e.isDirectory() ? staticRoutes(path.join(dir, e.name)) : /\.static\.tsx?$/.test(e.name) ? [path.join(dir, e.name)] : [],
    );

  it("reaches no Prisma, no SDK, no API/server-cache module and no secret", () => {
    const entries = [...staticRoutes(path.join(ROOT, "app")), path.join(ROOT, "lib/data/fixture-source.ts")];
    expect(entries.length).toBe(5); // layout + 3 pages + the source
    const { files, packages } = walk(entries);
    const forbiddenFiles = files.filter((f) =>
      /^lib\/(generated\/|server\/(db|api-data|views|drafts|proposals|webhook|extraction\/(anthropic|run))\.ts$|data\/prisma-source\.ts$)/.test(f),
    );
    expect(forbiddenFiles).toEqual([]);
    expect(packages.filter((p) => /^@prisma\/|^@anthropic-ai\/|^prisma/.test(p))).toEqual([]);
    const secretReads = files.filter((f) => /\.(ts|tsx)$/.test(f) && /process\.env(\.|\[["'])(ANTHROPIC_API_KEY|CIRCLEBACK_SIGNING_SECRET|DATABASE_URL)/.test(readFileSync(f, "utf8")));
    expect(secretReads).toEqual([]);
    // The walk is real: it does reach the shared projection, validation and webhook code.
    for (const f of ["lib/perspectives/view.ts", "lib/server/extraction/validate.ts", "lib/server/webhook-core.ts", "lib/server/draft-input.ts"]) {
      expect(files).toContain(f);
    }
  });
});
