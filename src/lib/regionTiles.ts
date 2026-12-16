// The desktop home page's region tiles (components/home/RegionsSection.tsx). Imports nothing.
//
// While the counts load (null) every region is drawn, as before, with a blank line where its count goes.
// Once they are known only regions with homes are drawn, in the list's order, so the first of them leads.

export function shownRegions<R extends { name: string }>(regions: readonly R[], counts: Record<string, number> | null): R[] {
  if (counts === null) return [...regions]
  return regions.filter((r) => (counts[r.name] ?? 0) > 0)
}
