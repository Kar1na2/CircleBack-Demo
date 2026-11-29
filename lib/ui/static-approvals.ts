"use client";

import { useSyncExternalStore } from "react";
import { z } from "zod";
import type { ProposalDto, ProposalList } from "@/lib/perspectives/proposals";

/**
 * Static demo only: approvals live in this browser, not on a server. Stored in localStorage under a versioned key,
 * every access wrapped in try/catch, with an in-memory copy that keeps working when storage is blocked (private
 * mode, quota, disabled cookies). Keyed by the proposal's idempotency key, which is stable across builds.
 */

export const STORAGE_KEY = "follow-through:static-demo:approvals:v1";

const approvalSchema = z
  .object({ approvedAt: z.iso.datetime({ offset: true }), subject: z.string().optional(), body: z.string().optional() })
  .strict();
const storeSchema = z.record(z.string(), approvalSchema);
export type StaticApprovals = z.infer<typeof storeSchema>;

const EMPTY: StaticApprovals = Object.freeze({}) as StaticApprovals;
let snapshot: StaticApprovals | null = null;
let memory: StaticApprovals = EMPTY;
const listeners = new Set<() => void>();

function readStorage(): StaticApprovals {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return memory;
    const parsed = storeSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : memory;
  } catch {
    return memory;
  }
}

function write(next: StaticApprovals) {
  memory = next;
  snapshot = next;
  try {
    if (Object.keys(next).length === 0) window.localStorage.removeItem(STORAGE_KEY);
    else window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Storage unavailable: the in-memory copy still holds this tab's approvals.
  }
  for (const l of listeners) l();
}

function getSnapshot(): StaticApprovals {
  return (snapshot ??= readStorage());
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  const onStorage = (e: StorageEvent) => {
    if (e.key !== STORAGE_KEY) return;
    snapshot = readStorage();
    listener();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}

/** The approvals in this browser. Renders as "nothing approved" on the server and during hydration. */
export function useStaticApprovals(): StaticApprovals {
  return useSyncExternalStore(subscribe, getSnapshot, () => EMPTY);
}

export function approveStatic(key: string, edits?: { subject: string; body: string }) {
  write({ ...getSnapshot(), [key]: { approvedAt: new Date().toISOString(), ...edits } });
}

export function resetStaticApprovals() {
  write(EMPTY);
}

/** The precomputed proposals with this browser's approvals (and approved email edits) applied. */
export function applyStaticApprovals(list: ProposalList, approvals: StaticApprovals): ProposalList {
  return {
    ...list,
    proposals: list.proposals.map((p): ProposalDto => {
      const a = approvals[p.key];
      if (!a || p.status === "unavailable") return p;
      const approved = { ...p, status: "approved" as const, approvedAt: a.approvedAt };
      return approved.kind === "email_draft" && approved.content && a.subject && a.body
        ? { ...approved, content: { ...approved.content, subject: a.subject, body: a.body } }
        : approved;
    }),
  };
}
