/**
 * Series changeset (#501) — a sibling of the Wookieepedia (./changeset.ts) and
 * cleanup (./cleanup.ts) changesets. Pure and DB/network-free:
 * scripts/build-series-changeset.ts reads data/catalog-backup.csv and passes
 * the rows in. Applied by the same engine (scripts/apply-catalog-changeset.ts
 * → ./apply-plan.ts `planSeries`), dry-run by default, with before/after
 * optimistic concurrency per row.
 *
 * Field policy (`SERIES_POLICY` is written into the JSON):
 *   - series_name: rows of one series (same `seriesKey`, lib/series.ts) filed
 *     under 2+ names are renamed to one canonical name: the name that already
 *     carries series_order values, then a name without `Star Wars: `, then
 *     code-unit order. Never renames a row into a different series.
 *   - series_order: only fills nulls, never changes a curated order. In a series
 *     of 2+ rows, unordered rows get the next numbers after the existing 1..k
 *     in publication-date order, only when every one has a distinct date later
 *     than every ordered row. Umbrella labels, reissue editions and held series
 *     are listed in `unresolved` instead of guessed.
 */
import { preferCanonical, seriesKey } from '../series';

export const SERIES_KIND = 'catalog-series';
export const SERIES_VERSION = 1;

/** The live/backup columns the builder reads. */
export type SeriesRow = {
	readonly id: string;
	readonly slug: string;
	readonly title: string;
	readonly series_name: string | null;
	readonly series_order: number | null;
	readonly date_published: string | null;
};

export type SeriesState = {
	readonly series_name: string | null;
	readonly series_order: number | null;
};

export type SeriesFix = {
	readonly id: string;
	readonly slug: string;
	readonly title: string;
	readonly before: SeriesState;
	readonly after: SeriesState;
	readonly reason: string;
};

/** Rows left unordered on purpose, with why. */
export type SeriesHold = {
	readonly series: string;
	readonly slugs: string[];
	readonly reason: string;
};

export type SeriesChangeset = {
	readonly kind: typeof SERIES_KIND;
	readonly version: number;
	readonly as_of: string;
	readonly source: string;
	readonly policy: Record<string, string>;
	readonly series_fixes: SeriesFix[];
	readonly unresolved: SeriesHold[];
};

export const SERIES_POLICY: Record<string, string> = {
	series_name:
		'Rows of one series (same seriesKey: lowercased, leading "Star Wars: " then "The " dropped, trailing " novel series"/" series" dropped) filed under 2+ names are renamed to one name: the one that already carries series_order, then one without "Star Wars: ", then code-unit order.',
	series_order:
		'Fills nulls only, never changes a set order. In a series of 2+ rows, unordered rows get the numbers after the existing 1..k in publication-date order, only when each has a distinct date_published later than every ordered row. The number ranks the row among catalog rows, not the full published series. Umbrella labels, reissue editions and held series are listed under unresolved.',
};

/** Marketing umbrellas, not reading series: "Book #N" would mislead. */
const UMBRELLA_SERIES: readonly RegExp[] = [
	/^film novelizations$/i,
	/\bmedia project$/i,
	/\bpublishing program$/i,
	/^journey to star wars\b/i,
];

/** Series held for an operator decision, with the reason (exact catalog name). */
const HELD_SERIES: ReadonlyMap<string, string> = new Map([
	[
		'Star Wars: The High Republic',
		'middle-grade titles belong to The High Republic (Phase II/III); the phase is not recorded in repo data',
	],
]);

const byCodeUnit = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** A title like `Heir to the Empire: The 20th Anniversary Edition` whose base is another row. */
function isReissue(row: SeriesRow, group: readonly SeriesRow[]): boolean {
	const colon = row.title.indexOf(':');
	if (colon < 0 || !/\bedition\b/i.test(row.title.slice(colon))) return false;
	const base = row.title.slice(0, colon).trim();
	return group.some((r) => r.id !== row.id && r.title.trim() === base);
}

function pickCanonical(group: readonly SeriesRow[]): string {
	const names = [...new Set(group.map((r) => (r.series_name as string).trim()))];
	const ordered = new Set(
		group.filter((r) => r.series_order != null).map((r) => (r.series_name as string).trim()),
	);
	return names.sort((a, b) => {
		const oa = ordered.has(a) ? 0 : 1;
		const ob = ordered.has(b) ? 0 : 1;
		return oa !== ob ? oa - ob : preferCanonical(a, b);
	})[0];
}

type OrderPlan = { orders: Map<string, number>; holds: SeriesHold[] };

/** series_order fills for one series (already renamed to `name`). */
function planOrders(name: string, group: readonly SeriesRow[]): OrderPlan {
	const none: OrderPlan = { orders: new Map(), holds: [] };
	const unordered = group.filter((r) => r.series_order == null);
	if (group.length < 2 || unordered.length === 0) return none;
	const hold = (rows: readonly SeriesRow[], reason: string): SeriesHold => ({
		series: name,
		slugs: rows.map((r) => r.slug).sort(byCodeUnit),
		reason,
	});

	const held = HELD_SERIES.get(name);
	if (held) return { orders: new Map(), holds: [hold(unordered, held)] };
	if (UMBRELLA_SERIES.some((re) => re.test(name))) {
		return {
			orders: new Map(),
			holds: [hold(unordered, 'umbrella label, not a numbered reading series')],
		};
	}

	const holds: SeriesHold[] = [];
	const reissues = unordered.filter((r) => isReissue(r, group));
	if (reissues.length)
		holds.push(hold(reissues, 'reissue edition of a book already in the series'));
	const rest = unordered.filter((r) => !reissues.includes(r));
	if (rest.length === 0) return { orders: new Map(), holds };

	const ordered = group.filter((r) => r.series_order != null);
	const existing = ordered.map((r) => r.series_order as number).sort((a, b) => a - b);
	if (existing.some((n, i) => n !== i + 1)) {
		holds.push(hold(rest, `existing series_order is not 1..${existing.length}`));
		return { orders: new Map(), holds };
	}
	if (rest.some((r) => !r.date_published)) {
		holds.push(hold(rest, 'a row has no date_published'));
		return { orders: new Map(), holds };
	}
	const dates = rest.map((r) => r.date_published as string);
	if (new Set(dates).size !== dates.length) {
		holds.push(hold(rest, 'rows share a date_published'));
		return { orders: new Map(), holds };
	}
	if (ordered.length) {
		const known = ordered.map((r) => r.date_published);
		const latest = known.every(Boolean) ? (known as string[]).sort(byCodeUnit).at(-1) : null;
		const earliestNew = [...dates].sort(byCodeUnit)[0];
		if (!latest || earliestNew <= latest) {
			holds.push(hold(rest, 'publication dates interleave with the ordered rows'));
			return { orders: new Map(), holds };
		}
	}
	const orders = new Map<string, number>();
	[...rest]
		.sort((a, b) => byCodeUnit(a.date_published as string, b.date_published as string))
		.forEach((r, i) => orders.set(r.id, existing.length + i + 1));
	return { orders, holds };
}

/** Build the series changeset from catalog rows. Deterministic for fixed input. */
export function buildSeriesChangeset(
	rows: readonly SeriesRow[],
	asOf: string,
	source = 'data/catalog-backup.csv',
): SeriesChangeset {
	const groups = new Map<string, SeriesRow[]>();
	for (const r of rows) {
		if (!r.series_name?.trim()) continue;
		const key = seriesKey(r.series_name);
		groups.set(key, [...(groups.get(key) ?? []), r]);
	}

	const fixes: SeriesFix[] = [];
	const unresolved: SeriesHold[] = [];
	for (const group of groups.values()) {
		const name = pickCanonical(group);
		const { orders, holds } = planOrders(name, group);
		unresolved.push(...holds);
		for (const r of group) {
			const current = (r.series_name as string).trim();
			const order = orders.get(r.id);
			const renamed = current !== r.series_name || current !== name;
			if (!renamed && order == null) continue;
			const notes: string[] = [];
			if (renamed) notes.push(`series_name "${r.series_name}" → "${name}" (same series)`);
			if (order != null) notes.push(`series_order → ${order} (publication order)`);
			fixes.push({
				id: r.id,
				slug: r.slug,
				title: r.title,
				before: { series_name: r.series_name, series_order: r.series_order },
				after: { series_name: name, series_order: order ?? r.series_order },
				reason: notes.join('; '),
			});
		}
	}

	fixes.sort(
		(a, b) =>
			byCodeUnit(a.after.series_name as string, b.after.series_name as string) ||
			(a.after.series_order ?? Number.POSITIVE_INFINITY) -
				(b.after.series_order ?? Number.POSITIVE_INFINITY) ||
			byCodeUnit(a.slug, b.slug),
	);
	unresolved.sort((a, b) => byCodeUnit(a.series, b.series) || byCodeUnit(a.reason, b.reason));
	return {
		kind: SERIES_KIND,
		version: SERIES_VERSION,
		as_of: asOf,
		source,
		policy: SERIES_POLICY,
		series_fixes: fixes,
		unresolved,
	};
}

/** Problems that block ANY real write of a series changeset. */
export function seriesBlockingProblems(cs: SeriesChangeset): string[] {
	const out: string[] = [];
	if (cs.kind !== SERIES_KIND) out.push(`changeset kind "${cs.kind}" is not "${SERIES_KIND}"`);
	if (cs.version !== SERIES_VERSION) {
		out.push(`series version ${cs.version} ≠ supported ${SERIES_VERSION}`);
	}
	const seen = new Set<string>();
	for (const f of cs.series_fixes) {
		if (seen.has(f.id)) out.push(`duplicate series_fix for "${f.slug}"`);
		seen.add(f.id);
		const { before, after } = f;
		if (!after.series_name?.trim()) out.push(`series_fix "${f.slug}" clears series_name`);
		else if (
			before.series_name == null ||
			seriesKey(before.series_name) !== seriesKey(after.series_name)
		)
			out.push(`series_fix "${f.slug}" moves the row to a different series`);
		if (before.series_order != null && after.series_order !== before.series_order)
			out.push(`series_fix "${f.slug}" would change a set series_order`);
		const o = after.series_order;
		if (o != null && (!Number.isInteger(o) || o < 1))
			out.push(`series_fix "${f.slug}" has invalid series_order ${o}`);
		if (before.series_name === after.series_name && before.series_order === after.series_order)
			out.push(`series_fix "${f.slug}" changes nothing`);
	}
	return out;
}
