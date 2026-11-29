"use client";

import type { ReactNode } from "react";
import { isExternalView, type InternalSection, type PerspectiveView } from "@/lib/perspectives/types";
import { splitSections } from "@/lib/ui/sections";
import type { People } from "./people";
import { SignalItem } from "./SignalItem";

/** The viewer's non-empty sections in config order (server-built). Empty ones go to `EmptySections`. */
export function SectionList({ view, people }: { view: PerspectiveView; people: People }) {
  if (isExternalView(view)) {
    return (
      <div className="space-y-3">
        {splitSections(view.sections).filled.map((s) => (
          <SectionCard key={s.id} id={s.id} title={s.title} badge={String(s.items.length)} empty={s.items.length === 0}>
            {s.items.map((item) => (
              <SignalItem key={item.id} side="external" item={item} people={people} />
            ))}
          </SectionCard>
        ))}
      </div>
    );
  }
  return (
    <div className="space-y-3">
      {splitSections(view.sections).filled.map((s) => (
        <SectionCard key={s.id} id={s.id} title={s.title} badge={internalBadge(s)} empty={s.items.length === 0}>
          {s.items.map((item) => (
            <SignalItem
              key={item.type === "rubric" ? item.rubricKey : item.id}
              side="internal"
              item={item}
              emphasis={s.emphasis}
              people={people}
            />
          ))}
        </SectionCard>
      ))}
    </div>
  );
}

/** One muted line at the bottom of the pane: "Nothing here: Your decisions". Renders nothing when no section is empty. */
export function EmptySections({ view }: { view: PerspectiveView }) {
  const { emptyTitles } = splitSections<{ title: string; items: readonly unknown[] }>(view.sections);
  if (emptyTitles.length === 0) return null;
  return (
    <p data-empty-sections="" className="px-1 pt-1 text-[12.5px] text-slate-400">
      Nothing here: {emptyTitles.join(" · ")}
    </p>
  );
}

function internalBadge(section: InternalSection): string | null {
  const rubric = section.items.filter((i) => i.type === "rubric");
  if (rubric.length > 0) {
    return `${rubric.filter((r) => r.coverage.length > 0).length} of ${rubric.length} discussed`;
  }
  return String(section.items.length);
}

function SectionCard({
  id,
  title,
  badge,
  empty,
  children,
}: {
  id: string;
  title: string;
  badge: string | null;
  empty: boolean;
  children: ReactNode;
}) {
  return (
    <section data-section={id} aria-label={title} className="rounded-lg border border-slate-200 bg-white">
      <header className="flex items-center gap-2 border-b border-slate-100 px-4 py-2">
        <h3 className="text-[13px] font-semibold text-slate-800">{title}</h3>
        {badge && (
          <span className="rounded-full bg-slate-100 px-1.5 text-[11.5px] font-medium leading-[18px] tabular-nums text-slate-500">
            {badge}
          </span>
        )}
      </header>
      {empty ? (
        <p className="px-4 py-2.5 text-[13px] text-slate-400">Nothing here</p>
      ) : (
        <ul className="divide-y divide-slate-100 px-4">{children}</ul>
      )}
    </section>
  );
}
