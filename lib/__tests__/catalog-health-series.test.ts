import { describe, expect, it } from 'vitest';
import { type Finding, type HealthRow, runOfflineChecks } from '../catalog-health';

const row = (
	slug: string,
	series_name: string | null,
	series_order: number | null,
	isbn: string,
): HealthRow => ({
	slug,
	isbn: [isbn],
	primary_isbn: isbn,
	cover_image: `https://covers.example/${slug}.jpg`,
	synopsis: 'A synopsis.',
	series_name,
	series_order,
});

const seriesFindings = (rows: HealthRow[]): Finding[] =>
	runOfflineChecks(rows).filter(
		(f) => f.check === 'series-name-split' || f.check === 'series-order-missing',
	);

describe('series checks (#501)', () => {
	it('warns when X-Wing and Star Wars: X-Wing novel series split one series', () => {
		const found = seriesFindings([
			row('x-wing-rogue-squadron', 'X-Wing', 1, '9780553568011'),
			row('x-wing-wedges-gamble', 'X-Wing', 2, '9780553568028'),
			row('x-wing-isards-revenge', 'Star Wars: X-Wing novel series', 3, '9780553578034'),
		]);
		const split = found.filter((f) => f.check === 'series-name-split');
		expect(split).toHaveLength(1);
		expect(split[0].severity).toBe('warning');
		expect(split[0].message).toContain('"X-Wing"');
		expect(split[0].message).toContain('"Star Wars: X-Wing novel series"');
		expect(split[0].slugs).toEqual([
			'x-wing-isards-revenge',
			'x-wing-rogue-squadron',
			'x-wing-wedges-gamble',
		]);
	});

	it('warns on a row with a series name but no order in a series of 2+ books', () => {
		const found = seriesFindings([
			row('before-the-storm', 'The Black Fleet Crisis', 1, '9780553571493'),
			row('shield-of-lies', 'The Black Fleet Crisis', null, '9780553571509'),
		]);
		const missing = found.filter((f) => f.check === 'series-order-missing');
		expect(missing).toHaveLength(1);
		expect(missing[0].severity).toBe('warning');
		expect(missing[0].slugs).toEqual(['shield-of-lies']);
	});

	it('counts split names as one series when sizing it', () => {
		// One row under each name: only a 2-book series once the names fold together.
		const found = seriesFindings([
			row('mask-of-fear', 'Reign of the Empire', 1, '9780593723401'),
			row('edge-of-the-abyss', 'Star Wars: Reign of the Empire', null, '9780593723418'),
		]);
		expect(found.filter((f) => f.check === 'series-order-missing').map((f) => f.slugs)).toEqual([
			['edge-of-the-abyss'],
		]);
	});

	it('reports nothing for a clean catalog', () => {
		const found = seriesFindings([
			row('x-wing-rogue-squadron', 'X-Wing', 1, '9780553568011'),
			row('x-wing-wedges-gamble', 'X-Wing', 2, '9780553568028'),
			row('heir-to-the-empire', 'Thrawn Trilogy', 1, '9780553296129'),
			row('dark-force-rising', 'Thrawn Trilogy', 2, '9780553560718'),
			// Standalone in a series of one: no order needed.
			row('lost-tribe', 'Lost Tribe of the Sith', null, '9780345534422'),
			// Distinct series that share words.
			row('thrawn', 'Thrawn (Imperial)', 1, '9780345511270'),
			row('light-of-the-jedi', 'The High Republic (Phase I)', 1, '9780593157718'),
			row('path-of-deceit', 'The High Republic (Phase II)', 1, '9781368076111'),
			row('kenobi', null, null, '9780345546838'),
		]);
		expect(found).toEqual([]);
	});
});
