/**
 * Series-name normalisation, shared by the Wookieepedia derive step
 * (`lib/wookieepedia/derive.ts`), the catalog health check
 * (`lib/catalog-health.ts`) and the series changeset builder
 * (`lib/wookieepedia/series-changeset.ts`), so all three agree on when two
 * names are the same series.
 *
 * Wookieepedia names a series by its article title (`Star Wars: X-Wing novel
 * series`, `Star Wars: The Thrawn Trilogy`); the catalog uses the short name
 * (`X-Wing`, `Thrawn Trilogy`). `seriesKey` folds both to one key.
 */

/** Leading `Star Wars: ` on a Wookieepedia article title. */
const STAR_WARS_PREFIX = /^star wars:\s*/i;

/**
 * Comparison key for a series name: lowercased, curly apostrophes folded,
 * whitespace collapsed, a leading `Star Wars: ` and then a leading `The `
 * dropped, and a trailing ` novel series` / ` series` dropped.
 * `Star Wars: X-Wing novel series` and `X-Wing` both key to `x-wing`.
 */
export function seriesKey(name: string): string {
	return name
		.toLowerCase()
		.replace(/[‘’]/g, "'")
		.replace(/\s+/g, ' ')
		.trim()
		.replace(STAR_WARS_PREFIX, '')
		.replace(/^the\s+/, '')
		.replace(/\s+(?:novel\s+)?series$/, '')
		.trim();
}

/** Drop a leading `Star Wars: ` (the catalog never uses it). */
export function stripStarWarsPrefix(name: string): string {
	return name.replace(STAR_WARS_PREFIX, '').trim();
}

/**
 * Map a plain-text series name onto an existing catalog series name with the
 * same `seriesKey`. With no match, returns the name minus a leading
 * `Star Wars: `. Returns null for a blank name. When several existing names
 * share the key (a split the health check flags), a name without the
 * `Star Wars: ` prefix wins, then code-unit order, so the result is
 * deterministic.
 */
export function canonicalSeriesName(
	name: string | null,
	existing: readonly string[] = [],
): string | null {
	const text = name?.trim();
	if (!text) return null;
	const key = seriesKey(text);
	const match = existing
		.map((e) => e.trim())
		.filter((e) => e && seriesKey(e) === key)
		.sort(preferCanonical)[0];
	return match ?? (stripStarWarsPrefix(text) || null);
}

/** Sort order for same-key names: unprefixed before `Star Wars: `, then code-unit. */
export function preferCanonical(a: string, b: string): number {
	const pa = STAR_WARS_PREFIX.test(a) ? 1 : 0;
	const pb = STAR_WARS_PREFIX.test(b) ? 1 : 0;
	if (pa !== pb) return pa - pb;
	return a < b ? -1 : a > b ? 1 : 0;
}
