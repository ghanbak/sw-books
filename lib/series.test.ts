import { describe, expect, it } from 'vitest';
import { canonicalSeriesName, seriesKey, stripStarWarsPrefix } from './series';

describe('seriesKey', () => {
	it('folds Wookieepedia article titles onto catalog short names', () => {
		expect(seriesKey('Star Wars: X-Wing novel series')).toBe(seriesKey('X-Wing'));
		expect(seriesKey('Star Wars: The Thrawn Trilogy')).toBe(seriesKey('Thrawn Trilogy'));
		expect(seriesKey('Star Wars: Reign of the Empire')).toBe(seriesKey('Reign of the Empire'));
		expect(seriesKey('Star Wars: The New Jedi Order')).toBe(seriesKey('New Jedi Order'));
		expect(seriesKey('Galaxy’s  Edge')).toBe(seriesKey("galaxy's edge"));
	});

	it('keeps distinct series apart', () => {
		expect(seriesKey('Thrawn Trilogy')).not.toBe(seriesKey('Thrawn (Imperial)'));
		expect(seriesKey('The High Republic (Phase I)')).not.toBe(
			seriesKey('The High Republic (Phase II)'),
		);
		expect(seriesKey('Star Wars: The High Republic')).not.toBe(
			seriesKey('The High Republic (Phase I)'),
		);
		expect(seriesKey('The Han Solo Trilogy')).not.toBe(seriesKey('Han Solo Adventures'));
	});
});

describe('canonicalSeriesName', () => {
	it('maps to the existing catalog name with the same key', () => {
		expect(canonicalSeriesName('Star Wars: X-Wing novel series', ['Aftermath', 'X-Wing'])).toBe(
			'X-Wing',
		);
		expect(canonicalSeriesName('star wars: the thrawn trilogy', ['Thrawn Trilogy'])).toBe(
			'Thrawn Trilogy',
		);
	});

	it('prefers an unprefixed existing name when the catalog is already split', () => {
		expect(canonicalSeriesName('X-Wing', ['Star Wars: X-Wing novel series', 'X-Wing'])).toBe(
			'X-Wing',
		);
	});

	it('drops only the Star Wars: prefix when nothing matches', () => {
		expect(canonicalSeriesName('Star Wars: The Dark Nest Trilogy', ['X-Wing'])).toBe(
			'The Dark Nest Trilogy',
		);
		expect(canonicalSeriesName('Star Wars Rebels: Servants of the Empire')).toBe(
			'Star Wars Rebels: Servants of the Empire',
		);
		expect(stripStarWarsPrefix('Star Wars: Join the Resistance')).toBe('Join the Resistance');
	});

	it('returns null for blank input', () => {
		expect(canonicalSeriesName(null, ['X-Wing'])).toBeNull();
		expect(canonicalSeriesName('  ', ['X-Wing'])).toBeNull();
	});
});
