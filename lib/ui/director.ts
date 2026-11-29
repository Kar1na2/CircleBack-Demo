import type { WebhookDeliveryDto, WithheldItem } from "@/lib/perspectives/types";

/** Director strip text, from the director-only compare payload. Pure. */

/** Identical withheld entries collapse into one chip: "coverage ×3", "concern · competition". */
export function groupWithheld(items: readonly WithheldItem[]): { label: string; count: number }[] {
  const groups = new Map<string, number>();
  for (const item of items) {
    const label = item.topic ? `${item.type} · ${item.topic}` : item.type;
    groups.set(label, (groups.get(label) ?? 0) + 1);
  }
  return [...groups].map(([label, count]) => ({ label, count }));
}

/** "2 deliveries · signature valid · 1 duplicate ignored" */
export function webhookSummary(deliveries: readonly WebhookDeliveryDto[]): string {
  const n = deliveries.length;
  if (n === 0) return "no deliveries logged";
  const invalid = deliveries.filter((d) => !d.signatureValid).length;
  const duplicates = deliveries.filter((d) => d.duplicate).length;
  const parts = [
    `${n} ${n === 1 ? "delivery" : "deliveries"}`,
    invalid === 0 ? "signature valid" : `${invalid} invalid signature${invalid === 1 ? "" : "s"}`,
  ];
  if (duplicates > 0) parts.push(`${duplicates} duplicate${duplicates === 1 ? "" : "s"} ignored`);
  return parts.join(" · ");
}
