import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { type LiveState, planSeries, planSeriesFix } from './apply-plan';
import {
	SERIES_KIND,
	type SeriesChangeset,
	type SeriesFix,
	type SeriesRow,
	buildSeriesChangeset,
	seriesBlockingProblems,
} from './series-changeset';

const r = (
	slug: string,
	series_name: string | null,
	series_order: number | null,
	date_published: string | null,
	title = slug,
): SeriesRow => ({ id: `id-${slug}`, slug, title, series_name, series_order, date_published });

const fixFor = (cs: SeriesChangeset, slug: string) => cs.series_fixes.find((f) => f.slug === slug);

describe('buildSeriesChangeset (#501)', () => {
	it('renames the prefixed name and appends publication order after 1..k', () => {
		const cs = buildSeriesChangeset(
			[
				r('rogue-squadron', 'X-Wing', 1, '1996-01-01'),
				r('wedges-gamble', 'X-Wing', 2, '1996-05-01'),
				r('mercy-kill', 'Star Wars: X-Wing novel series', null, '2012-08-07'),
				r('isards-revenge', 'Star Wars: X-Wing novel series', null, '1999-04-13'),
			],
			'2026-11-30',
		);
		expect(cs.kind).toBe(SERIES_KIND);
		expect(fixFor(cs, 'isards-revenge')?.after).toEqual({ series_name: 'X-Wing', series_order: 3 });
		expect(fixFor(cs, 'mercy-kill')?.after).toEqual({ series_name: 'X-Wing', series_order: 4 });
		expect(fixFor(cs, 'rogue-squadron')).toBeUndefined();
		expect(cs.unresolved).toEqual([]);
		expect(seriesBlockingProblems(cs)).toEqual([]);
	});

	it('numbers a fully unordered series by publication date', () => {
		const cs = buildSeriesChangeset(
			[
				r('shield-of-lies', 'The Black Fleet Crisis', null, '1996-09-01'),
				r('before-the-storm', 'The Black Fleet Crisis', null, '1996-03-01'),
			],
			'2026-11-30',
		);
		expect(cs.series_fixes.map((f) => [f.slug, f.after.series_order])).toEqual([
			['before-the-storm', 1],
			['shield-of-lies', 2],
		]);
		expect(cs.series_fixes.every((f) => f.after.series_name === 'The Black Fleet Crisis')).toBe(
			true,
		);
	});

	it('renames a reissue edition but holds its order', () => {
		const cs = buildSeriesChangeset(
			[
				r('heir', 'Thrawn Trilogy', 1, '1991-05-01', 'Heir to the Empire'),
				r('dfr', 'Thrawn Trilogy', 2, '1992-05-01', 'Dark Force Rising'),
				r(
					'heir-20th',
					'Star Wars: The Thrawn Trilogy',
					null,
					'2011-09-06',
					'Heir to the Empire: The 20th Anniversary Edition',
				),
			],
			'2026-11-30',
		);
		expect(fixFor(cs, 'heir-20th')?.after).toEqual({
			series_name: 'Thrawn Trilogy',
			series_order: null,
		});
		expect(cs.unresolved).toEqual([
			{
				series: 'Thrawn Trilogy',
				slugs: ['heir-20th'],
				reason: 'reissue edition of a book already in the series',
			},
		]);
	});

	it('does not guess: umbrellas, shared dates, interleaved dates and gaps are held', () => {
		const cs = buildSeriesChangeset(
			[
				r('ep1', 'Film novelizations', null, '1999-04-21'),
				r('ep2', 'Film novelizations', null, '2002-04-23'),
				r('a', 'Same Day', null, '2015-09-04'),
				r('b', 'Same Day', null, '2015-09-04'),
				r('c1', 'Interleaved', 1, '2000-01-01'),
				r('c2', 'Interleaved', null, '1999-01-01'),
				r('g1', 'Gappy', 1, '2000-01-01'),
				r('g3', 'Gappy', 3, '2001-01-01'),
				r('g4', 'Gappy', null, '2002-01-01'),
				r('solo', 'Standalone', null, '2002-01-01'),
			],
			'2026-11-30',
		);
		expect(cs.series_fixes).toEqual([]);
		expect(cs.unresolved.map((h) => [h.series, h.slugs])).toEqual([
			['Film novelizations', ['ep1', 'ep2']],
			['Gappy', ['g4']],
			['Interleaved', ['c2']],
			['Same Day', ['a', 'b']],
		]);
	});

	it('never changes a set series_order', () => {
		const cs = buildSeriesChangeset(
			[
				r('one', 'Reign of the Empire', 1, '2025-02-25'),
				r('two', 'Star Wars: Reign of the Empire', 5, '2026-09-15'),
			],
			'2026-11-30',
		);
		expect(fixFor(cs, 'two')?.after).toEqual({
			series_name: 'Reign of the Empire',
			series_order: 5,
		});
		expect(seriesBlockingProblems(cs)).toEqual([]);
	});
});

describe('seriesBlockingProblems', () => {
	const base: SeriesFix = {
		id: 'id-x',
		slug: 'x',
		title: 'X',
		before: { series_name: 'Star Wars: X-Wing novel series', series_order: null },
		after: { series_name: 'X-Wing', series_order: 8 },
		reason: '',
	};
	const cs = (fix: Partial<SeriesFix>): SeriesChangeset => ({
		...buildSeriesChangeset([], '2026-11-30'),
		series_fixes: [{ ...base, ...fix }],
	});

	it('accepts a same-series rename with an order fill', () => {
		expect(seriesBlockingProblems(cs({}))).toEqual([]);
	});

	it('blocks moving a row to another series, changing a set order, and no-ops', () => {
		expect(
			seriesBlockingProblems(cs({ after: { series_name: 'Aftermath', series_order: 8 } })),
		).toEqual(['series_fix "x" moves the row to a different series']);
		expect(
			seriesBlockingProblems(
				cs({ before: { series_name: 'X-Wing', series_order: 2 }, after: base.after }),
			),
		).toEqual(['series_fix "x" would change a set series_order']);
		expect(seriesBlockingProblems(cs({ after: base.before }))).toEqual([
			'series_fix "x" changes nothing',
		]);
		expect(
			seriesBlockingProblems(cs({ after: { series_name: 'X-Wing', series_order: 0 } })),
		).toEqual(['series_fix "x" has invalid series_order 0']);
	});
});

describe('planSeriesFix', () => {
	const fix: SeriesFix = {
		id: 'id-x',
		slug: 'x',
		title: 'X',
		before: { series_name: 'Star Wars: X-Wing novel series', series_order: null },
		after: { series_name: 'X-Wing', series_order: 8 },
		reason: 'rename; order',
	};
	const live = (over: Partial<LiveState>): LiveState => ({
		id: 'id-x',
		slug: 'x',
		title: 'X',
		canon: 'Legends',
		isbn: [],
		primary_isbn: null,
		date_published: null,
		format: null,
		cover_image: null,
		synopsis: null,
		series_name: 'Star Wars: X-Wing novel series',
		series_order: null,
		...over,
	});

	it('applies only the changed columns from the reviewed before state', () => {
		const step = planSeriesFix(fix, live({}));
		expect(step.action).toBe('apply');
		expect(step.patch).toEqual({ series_name: 'X-Wing', series_order: 8 });
		const nameOnly = planSeriesFix(
			{ ...fix, after: { series_name: 'X-Wing', series_order: null } },
			live({}),
		);
		expect(nameOnly.patch).toEqual({ series_name: 'X-Wing' });
	});

	it('skips when applied and conflicts when the row moved on', () => {
		expect(planSeriesFix(fix, live({ series_name: 'X-Wing', series_order: 8 })).action).toBe(
			'skip',
		);
		expect(planSeriesFix(fix, live({ series_order: 3 })).action).toBe('conflict');
		expect(planSeriesFix(fix, live({ slug: 'y' })).action).toBe('conflict');
		expect(planSeriesFix(fix, null).action).toBe('conflict');
	});

	it('plans every fix by id', () => {
		const cs = { ...buildSeriesChangeset([], '2026-11-30'), series_fixes: [fix] };
		expect(planSeries(cs, [live({})]).map((s) => s.action)).toEqual(['apply']);
	});
});

describe('apply-catalog-changeset wiring', () => {
	const src = readFileSync(resolve(__dirname, '../../scripts/apply-catalog-changeset.ts'), 'utf-8');
	it('loads the series kind with its planner, guards and live columns', () => {
		expect(src).toMatch(/kind\s*===\s*SERIES_KIND/);
		expect(src).toMatch(/planSeries\(\s*cs\s*,\s*live\s*\)/);
		expect(src).toMatch(/seriesBlockingProblems\(\s*cs\s*\)/);
		expect(src).toMatch(/planSeriesFix\(/);
		expect(src).toMatch(/LIVE_COLUMNS\s*=[\s\S]*?series_name, series_order'/);
	});
});
