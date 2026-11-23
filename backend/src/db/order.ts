export type SortOrder = "asc" | "desc";

/**
 * ORDER BY from a whitelist: `map` turns the public sort key into a trusted SQL expression, so a
 * client string never reaches SQL. Without a known key the `fallback` (which carries its own tie-break) applies.
 */
export function orderBy(map: Record<string, string>, sort: string | undefined, order: SortOrder | undefined, fallback: string, tieBreak: string): string {
  const col = sort ? map[sort] : undefined;
  if (!col) return `ORDER BY ${fallback}`;
  return `ORDER BY ${col} ${order === "desc" ? "DESC" : "ASC"} NULLS LAST, ${tieBreak}`;
}
