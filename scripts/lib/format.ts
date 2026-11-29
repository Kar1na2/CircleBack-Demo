import type { ExpectedFile } from "@/lib/eval/expected";
import type { EvalReport } from "@/lib/eval/score";
import type { RejectedSignal, Signal } from "@/lib/signals/schema";

/** One readable line per signal for script output. */
export function formatSignalLine(s: Signal): string {
  const segs = s.evidence.map((e) => e.segment).join(",");
  switch (s.type) {
    case "commitment":
      return `commitment  ${s.owner} → ${s.beneficiary ?? "-"} · ${s.strength}${s.condition ? ` (${s.condition})` : ""} · due ${s.due ?? "-"} · "${s.action}" [${segs}]`;
    case "decision":
      return `decision    ${s.decidedBy.join("+")} · ${s.status}${s.condition ? ` (${s.condition})` : ""} · ${s.summary} [${segs}]`;
    case "question":
      return `question    ${s.askedBy} → ${s.directedTo ?? "room"} · ${s.status} · ${s.summary} [${segs}]`;
    case "concern":
      return `concern     ${s.raisedBy} · ${s.topic} · ${s.status} · ${s.summary} [${segs}]`;
    case "coverage":
      return `coverage    ${s.rubricKey} · ${s.summary} [${segs}]`;
  }
}

/** Prints one meeting's eval result: each expected item, distractor and coverage checks, extras, rejections. */
export function printEvalReport(report: EvalReport, expected: ExpectedFile, rejected: readonly RejectedSignal[]): void {
  for (const r of report.items) {
    const ok = r.failures.length === 0;
    const label = `${r.item.type} "${r.item.quoteIncludes}"`;
    console.log(`  ${ok ? "✓" : "✗"} ${label}${ok ? "" : `\n      ${r.failures.join("\n      ")}`}`);
  }
  for (const h of report.distractorHits) console.log(`  ✗ distractor cited: "${h.needle}" by ${h.signalIds.join(", ")}`);
  if (expected.mustNotExtract.length && report.distractorHits.length === 0) {
    console.log(`  ✓ distractor not cited: ${expected.mustNotExtract.map((n) => `"${n}"`).join(", ")}`);
  }
  for (const f of report.forbiddenCoverage) console.log(`  ✗ ${f.rubricKey} must not be covered: ${f.signalIds.join(", ")}`);
  if (expected.mustNotCover?.length && report.forbiddenCoverage.length === 0) {
    console.log(`  ✓ not covered: ${expected.mustNotCover.join(", ")}`);
  }
  if (report.extras.length) {
    console.log(`  extra signals (not in the expected file, not a failure):`);
    for (const s of report.extras) console.log(`    · ${formatSignalLine(s)}`);
  }
  console.log(`  rejected by validation: ${rejected.length}`);
  for (const r of rejected) console.log(`    · ${r.type} [${r.stage}] ${r.reason}`);
  console.log(report.passed ? "  PASS\n" : "  FAIL\n");
}
