"use client";

import type { ReactNode } from "react";
import { isExternalView, type InternalSection, type PerspectiveView } from "@/lib/perspectives/types";
import type { People } from "./people";
import { SignalItem } from "./SignalItem";

/** The viewer's sections in config order (server-built). Empty sections say "Nothing here". */
export function SectionList({ view, people }: { view: PerspectiveView; people: People }) {
  if (isExternalView(view)) {
    return (
      <div className="space-y-3">
        {view.sections.map((s) => (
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
      {view.sections.map((s) => (
        <SectionCard key={s.id} id={s.id} title={s.title} badge={internalBadge(s)} empty={s.items.length === 0}>
          {s.items.map((item) => (
            <SignalItem
              key={item.type === "rubric" ? item.rubricKey : item.type === "crm_update" ? "crm" : item.id}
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

function internalBadge(section: InternalSection): string | null {
  const rubric = section.items.filter((i) => i.type === "rubric");
  if (rubric.length > 0) {
    return `${rubric.filter((r) => r.coverage.length > 0).length} of ${rubric.length} discussed`;
  }
  if (section.items.some((i) => i.type === "crm_update")) return null;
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
