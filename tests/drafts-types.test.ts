import { expect, it } from "vitest";
import type { ExternalView, InternalView, PerspectiveView } from "@/lib/perspectives/types";
import { draftFactsFor, draftInputHash, getEmailDraft } from "@/lib/server/drafts";
import type { Signal } from "@/lib/signals/schema";

/**
 * A draft's only content input is the RECIPIENT's external view, enforced by the type signature. Each call below
 * that tries another input is marked @ts-expect-error, so `pnpm typecheck` FAILS if any of them ever compiles.
 * This function is never called; it exists for the compiler.
 */
export function compileTimeDraftInputChecks(
  external: ExternalView,
  internal: InternalView,
  either: PerspectiveView,
  signals: Signal[],
) {
  void getEmailDraft(external, "maya-chen", { allowLlm: false }); // the one allowed input
  void draftFactsFor(external, "maya-chen");
  void draftInputHash(external, "maya-chen", "m");

  // @ts-expect-error -- an internal view (the sender's own) can't be drafted from
  void getEmailDraft(internal, "maya-chen", { allowLlm: false });
  // @ts-expect-error -- raw signals can't be drafted from
  void getEmailDraft(signals, "maya-chen", { allowLlm: false });
  // @ts-expect-error -- an unnarrowed view might be internal
  void getEmailDraft(either, "maya-chen", { allowLlm: false });
  // @ts-expect-error -- the internal view can't be rendered as draft facts either
  void draftFactsFor(internal, "maya-chen");
  // @ts-expect-error -- nor raw signals
  void draftFactsFor(signals, "maya-chen");
  // @ts-expect-error -- an internal view can't even be hashed as a draft input
  void draftInputHash(internal, "maya-chen", "m");
}

it("the compile-time checks above exist (pnpm typecheck enforces them)", () => {
  expect(typeof compileTimeDraftInputChecks).toBe("function");
});
