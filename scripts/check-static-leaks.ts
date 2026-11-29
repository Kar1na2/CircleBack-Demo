/**
 * pnpm check:static-leaks [--out out]
 * The static-site version of "the browser never receives what it may hide". For every external viewer's page in
 * the export (Tom, Riley), every file of that page (index.html, the RSC .txt payloads, any JSON) must not contain:
 *   1. a leak-list word or a rubric label, outside the transcript (the transcript is the meeting both sides heard,
 *      so it may quote "Brightspend"; every encoding of each transcript line is removed before this check);
 *   2. an internal-only field name as a key ("strength":, \"condition\":, …), or proposal / director-only keys;
 *   3. the id of any signal the viewer's projection withholds;
 *   4. the title of any section that only other viewers have ("Deal blockers", "Rubric coverage", …).
 * It also proves it isn't vacuous: the viewer's own section titles and signal ids must be found in the files.
 * Pure: reads out/ and fixtures/ only. Exits 1 on any finding.
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { z } from "zod";
import { circlebackMeetingSchema } from "@/lib/circleback/schema";
import { meetingContextSchema } from "@/lib/meetings/context";
import { buildMeetingRecords } from "@/lib/meetings/records";
import { LEAK_WORDS } from "@/lib/perspectives/leak-words";
import { toMeetingData } from "@/lib/perspectives/meeting";
import { INTERNAL_ONLY_FIELDS, isExternalView, type PerspectiveView } from "@/lib/perspectives/types";
import { buildView } from "@/lib/perspectives/view";
import { signalSchema } from "@/lib/signals/schema";

const outArg = process.argv.indexOf("--out");
const OUT = path.resolve(outArg > 0 ? process.argv[outArg + 1] : "out");
const read = (...p: string[]): unknown => JSON.parse(readFileSync(path.join("fixtures", ...p), "utf8"));

/** Keys that only internal or director-only payloads carry. `summary` is allowed: external decisions have it. */
const FORBIDDEN_KEYS = [
  ...INTERNAL_ONLY_FIELDS.filter((f) => f !== "summary"),
  "proposals",
  "idempotencyKey",
  "withheldFromExternal",
  "labelsHiddenFromExternal",
  "deliveries",
  "banner",
];

// Every way a transcript line can be written into a page: as HTML text, inside RSC JSON, and inside the RSC
// payload that Next inlines in a <script> string (JSON-in-JSON, with &, <, > as \u0026, \u003c, \u003e).
const htmlText = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#x27;");
const jsonInner = (s: string) => JSON.stringify(s).slice(1, -1);
const htmlJson = (s: string) => s.replace(/&/g, "\\u0026").replace(/</g, "\\u003c").replace(/>/g, "\\u003e");
function encodings(text: string): string[] {
  const out = new Set<string>();
  for (const base of [text, htmlText(text)]) {
    for (const j of [base, jsonInner(base), jsonInner(jsonInner(base))]) {
      out.add(j);
      out.add(htmlJson(j));
    }
  }
  return [...out].sort((a, b) => b.length - a.length);
}
const stripAll = (content: string, lines: string[][]) =>
  lines.reduce((c, variants) => variants.reduce((acc, v) => acc.split(v).join(" "), c), content);

function filesOf(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    return statSync(full).isDirectory() ? filesOf(full) : [full];
  });
}
const sectionTitles = (v: PerspectiveView) => v.sections.map((s) => s.title);
const itemIds = (v: PerspectiveView) =>
  new Set(v.sections.flatMap((s) => s.items.flatMap((i) => (i.type === "rubric" ? i.coverage.map((c) => c.id) : [i.id]))));

function main(): number {
  if (!existsSync(OUT)) {
    console.error(`No ${path.relative(process.cwd(), OUT)}/ to check. Run pnpm build:static first.`);
    return 1;
  }
  const problems: string[] = [];
  let pages = 0;
  for (const file of readdirSync(path.join("fixtures", "payloads")).filter((f) => f.endsWith(".json")).sort()) {
    const payload = circlebackMeetingSchema.parse(read("payloads", file));
    const context = meetingContextSchema.parse(read("context", file));
    const built = buildMeetingRecords(payload, context);
    if (!built.ok) throw new Error(built.reason);
    const signals = z.object({ signals: z.array(signalSchema) }).parse(read("extractions", file)).signals;
    const meeting = toMeetingData(built.records, context, signals);
    const transcript = meeting.segments.map((s) => encodings(s.text));
    const rubricLabels = (context.rubric ?? []).map((r) => r.label);
    const views = meeting.attendees.filter((a) => a.role).map((a) => buildView(meeting, a.id));

    for (const view of views.filter(isExternalView)) {
      const who = `${meeting.id}/as/${view.viewer.id}`;
      const dir = path.join(OUT, "meetings", meeting.id, "as", view.viewer.id);
      if (!existsSync(dir)) {
        problems.push(`${who}: page missing from the export`);
        continue;
      }
      const files = filesOf(dir).filter((f) => /\.(html|txt|json)$/.test(f));
      const own = sectionTitles(view);
      const othersOnly = [...new Set(views.filter((v) => v !== view).flatMap(sectionTitles))].filter((t) => !own.includes(t));
      const visible = itemIds(view);
      const withheld = meeting.signals.map((s) => s.id).filter((id) => !visible.has(id));
      const all = files.map((f) => readFileSync(f, "utf8")).join("\n");
      const outside = stripAll(all, transcript);

      // Non-vacuous: this is the viewer's real page, and stripping the transcript actually removed something.
      for (const t of own) if (!all.includes(t)) problems.push(`${who}: own section "${t}" not found (wrong files?)`);
      for (const id of visible) if (!all.includes(id)) problems.push(`${who}: own signal ${id} not found (wrong files?)`);
      const inTranscriptOnly = [...LEAK_WORDS].filter((w) => all.toLowerCase().includes(w.toLowerCase()));

      for (const f of files) {
        const rel = path.relative(OUT, f);
        const raw = readFileSync(f, "utf8");
        const text = stripAll(raw, transcript);
        for (const w of [...LEAK_WORDS, ...rubricLabels]) {
          if (text.toLowerCase().includes(w.toLowerCase())) problems.push(`${rel}: leak word "${w}" outside the transcript`);
        }
        for (const k of FORBIDDEN_KEYS) {
          if (new RegExp(`["\\\\]${k}\\\\*"\\s*:`).test(raw)) problems.push(`${rel}: internal-only key "${k}"`);
        }
        for (const id of withheld) if (raw.includes(id)) problems.push(`${rel}: withheld signal ${id}`);
        for (const t of othersOnly) if (text.includes(t)) problems.push(`${rel}: another viewer's section "${t}"`);
      }
      pages++;
      console.log(
        `■ ${who}: ${files.length} files, ${(all.length / 1024).toFixed(0)} KB · ` +
          `${withheld.length} withheld ids, ${othersOnly.length} other-viewer section titles, ${FORBIDDEN_KEYS.length} keys and ` +
          `${LEAK_WORDS.length + rubricLabels.length} words checked · own ${own.length} sections / ${visible.size} ids found · ` +
          `transcript-only words removed before the check: ${inTranscriptOnly.filter((w) => !outside.toLowerCase().includes(w.toLowerCase())).join(", ") || "none"}`,
      );
    }
  }
  if (pages === 0) problems.push("no external viewer pages were checked");
  if (problems.length > 0) {
    console.error(`\n✗ ${problems.length} finding(s):\n  ${problems.join("\n  ")}`);
    return 1;
  }
  console.log(`✓ ${pages} external viewer pages: nothing they may not see is in the static build's output`);
  return 0;
}

process.exit(main());
