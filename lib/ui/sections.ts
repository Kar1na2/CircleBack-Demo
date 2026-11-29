/**
 * Empty sections don't get a card: they are listed together on one muted line at the bottom of the pane
 * ("Nothing here: Your decisions"), so a view opens on content. Pure.
 */
export function splitSections<T extends { title: string; items: readonly unknown[] }>(
  sections: readonly T[],
): { filled: T[]; emptyTitles: string[] } {
  return {
    filled: sections.filter((s) => s.items.length > 0),
    emptyTitles: sections.filter((s) => s.items.length === 0).map((s) => s.title),
  };
}
