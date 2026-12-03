import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { gbVolumeIsbns, lookupCandidatesFor, toIsoDate } from './lookup';

describe('gbVolumeIsbns', () => {
	it('returns ISBN-13s, converting ISBN-10s and dropping non-ISBN identifiers', () => {
		expect(
			gbVolumeIsbns({
				industryIdentifiers: [
					{ type: 'ISBN_13', identifier: '9780593982662' },
					{ type: 'ISBN_10', identifier: '0593982665' },
					{ type: 'OTHER', identifier: 'UOM:39015034223597' },
				],
			}),
		).toEqual(['9780593982662']);
		expect(gbVolumeIsbns({})).toEqual([]);
	});
});

describe('toIsoDate', () => {
	const zones = ['UTC', 'Pacific/Auckland', 'Asia/Tokyo', 'America/Los_Angeles'];
	const originalTz = process.env.TZ;
	afterEach(() => {
		// `process.env.TZ = undefined` would store the string "undefined".
		if (originalTz === undefined) Reflect.deleteProperty(process.env, 'TZ');
		else process.env.TZ = originalTz;
	});

	for (const tz of zones) {
		it(`keeps the calendar day in ${tz}`, () => {
			process.env.TZ = tz;
			// Open Library publish_date shapes
			expect(toIsoDate('May 5, 2015')).toBe('2015-05-05');
			expect(toIsoDate('January 1, 2015')).toBe('2015-01-01');
			expect(toIsoDate('Oct 2015')).toBe('2015-10-01');
			expect(toIsoDate('5 May 2015')).toBe('2015-05-05');
			// Google Books publishedDate shapes
			expect(toIsoDate('2015-05-05')).toBe('2015-05-05');
			expect(toIsoDate('2015-05')).toBe('2015-05-01');
			expect(toIsoDate('2015')).toBe('2015-01-01');
		});
	}

	it('returns null for empty or unparseable input', () => {
		expect(toIsoDate(undefined)).toBe(null);
		expect(toIsoDate(null)).toBe(null);
		expect(toIsoDate('')).toBe(null);
		expect(toIsoDate('not a date')).toBe(null);
	});
});

describe('lookupCandidatesFor title search (#531)', () => {
	type Hit = { title: string; subtitle?: string; authors?: string[]; publisher: string };
	const WRONG: Hit = {
		title: 'Heir to the Empire',
		authors: ['Timothy Zahn'],
		publisher: 'Wrong',
	};
	const RIGHT: Hit = { title: 'Dark Force Rising', authors: ['Timothy Zahn'], publisher: 'Right' };
	const ISBN_WRONG = '9780553296129';
	const ISBN_RIGHT = '9780553404715';
	const isbnOf = (h: Hit) => (h.publisher === 'Wrong' ? ISBN_WRONG : ISBN_RIGHT);

	let urls: URL[] = [];
	afterEach(() => vi.unstubAllGlobals());

	/** Serve `hits` from both sources; GB honours maxResults, OL honours fields. */
	function serve(hits: Hit[]) {
		urls = [];
		vi.stubGlobal('fetch', async (raw: string) => {
			const url = new URL(raw);
			urls.push(url);
			if (url.host === 'www.googleapis.com') {
				const items = hits.slice(0, Number(url.searchParams.get('maxResults'))).map((h) => ({
					volumeInfo: {
						...h,
						description: `${h.publisher} synopsis`,
						industryIdentifiers: [{ type: 'ISBN_13', identifier: isbnOf(h) }],
					},
				}));
				return Response.json({ items });
			}
			if (url.pathname === '/search.json') {
				const fields = url.searchParams.get('fields')?.split(',') ?? [];
				const docs = hits.map((h, i) => {
					const doc = {
						key: `/works/OL${i}W`,
						title: h.title,
						subtitle: h.subtitle,
						author_name: h.authors,
						publisher: [h.publisher],
						isbn: [isbnOf(h)],
					};
					return Object.fromEntries(Object.entries(doc).filter(([k]) => fields.includes(k)));
				});
				return Response.json({ docs });
			}
			const hit = hits[Number(url.pathname.match(/OL(\d+)W/)?.[1])];
			return Response.json({ description: `${hit?.publisher} synopsis` });
		});
	}

	const strict = (title: string, authors: string[] | null) =>
		lookupCandidatesFor(
			{ isbn: null, title, author: authors?.[0] ?? '' },
			{ mustMatch: { authors } },
		);

	for (const source of ['ol', 'gb'] as const) {
		describe(source, () => {
			const right = {
				publisher: 'Right',
				isbn: [ISBN_RIGHT],
				synopsis: 'Right synopsis',
			};

			it('strict: returns nothing when the only hit is another book by the author', async () => {
				serve([WRONG]);
				expect((await strict('A Brand New Zahn Novel', ['Timothy Zahn']))[source]).toEqual({});
			});

			it('strict: skips a wrong first hit and uses the later match', async () => {
				serve([WRONG, RIGHT]);
				const res = await strict('Dark Force Rising', ['Timothy Zahn']);
				expect(res[source]).toMatchObject(right);
			});

			it('strict: rejects the same title by another author, or with no author', async () => {
				serve([
					{ ...RIGHT, authors: ['Someone Else'] },
					{ ...RIGHT, authors: undefined },
				]);
				expect((await strict('Dark Force Rising', ['Timothy Zahn']))[source]).toEqual({});
			});

			it.each([
				['null', null],
				['empty', []],
				['blank', ['  ']],
			])('strict: a book whose author is %s gets nothing, unsearched', async (_l, authors) => {
				serve([RIGHT]);
				expect((await strict('Dark Force Rising', authors))[source]).toEqual({});
				expect(urls).toEqual([]);
			});

			it('strict: accepts any of several authors', async () => {
				serve([RIGHT]);
				const res = await strict('Dark Force Rising', ['Other Name', 'Timothy Zahn']);
				expect(res[source]).toMatchObject(right);
			});

			const by = { authors: ['Chuck Wendig'], publisher: 'Wrong' };
			it.each<[string, Hit]>([
				['Aftermath', { ...by, title: 'Aftermath: Life Debt' }],
				['Aftermath', { ...by, title: 'Aftermath', subtitle: 'Life Debt' }],
				['Aftermath', { ...by, title: 'Life Debt: Aftermath (Star Wars)' }],
				['Life Debt: Aftermath', { ...by, title: 'Aftermath (Star Wars)' }],
				['Aftermath: Life Debt', { ...by, title: 'Aftermath: Star Wars' }],
				[
					'Thrawn Ascendancy (Book I: Chaos Rising)',
					{ ...by, title: 'Thrawn Ascendancy (Book II: Greater Good)' },
				],
				['Heir to the Empire', { ...by, title: 'Heir to the Empire (20th Anniversary Edition)' }],
				['Rogue One', { ...by, title: 'Rogue One: A Junior Novel' }],
				['Solo', { ...by, title: 'Solo', subtitle: 'Expanded Edition' }],
			])('strict: %s is not its sibling %o', async (title, hit) => {
				serve([hit]);
				expect((await strict(title, ['Chuck Wendig']))[source]).toEqual({});
			});

			const ok = { authors: ['Chuck Wendig'], publisher: 'Right' };
			it.each<[string, Hit]>([
				['Aftermath', { ...ok, title: 'Aftermath', subtitle: 'Star Wars' }],
				['Aftermath', { ...ok, title: 'Star Wars: Aftermath' }],
				['Aftermath', { ...ok, title: 'Aftermath', subtitle: 'A Star Wars Novel' }],
				['Tatooine Ghost', { ...ok, title: 'Tatooine Ghost: Star Wars Legends' }],
				[
					'Dark Force Rising',
					{ ...ok, title: 'Dark Force Rising: Star Wars Legends (The Thrawn Trilogy)' },
				],
				['Aftermath: Life Debt', { ...ok, title: 'Life Debt: Aftermath (Star Wars)' }],
				['Aftermath: Life Debt', { ...ok, title: 'Aftermath', subtitle: 'Life Debt' }],
				[
					'Catalyst: A Rogue One Novel',
					{ ...ok, title: 'Catalyst (Star Wars): A Rogue One Novel' },
				],
				[
					'The New Jedi Order: Traitor',
					{ ...ok, title: 'Traitor: Star Wars Legends (The New Jedi Order)' },
				],
				[
					'Thrawn Ascendancy (Book I: Chaos Rising)',
					{ ...ok, title: 'Thrawn Ascendancy (Book I: Chaos Rising)' },
				],
				['Star Wars: The Clone Wars', { ...ok, title: 'The Clone Wars (Star Wars)' }],
			])('strict: %s is the same book as %o', async (title, hit) => {
				serve([hit]);
				expect((await strict(title, ['Chuck Wendig']))[source]).toMatchObject(right);
			});

			it('strict: prefers an exact title over one with a trailing note', async () => {
				serve([{ ...RIGHT, title: 'Dark Force Rising (Sampler)', publisher: 'Wrong' }, RIGHT]);
				const res = await strict('Dark Force Rising', ['Timothy Zahn']);
				expect(res[source]).toMatchObject(right);
			});

			it.each([
				['a blank author', 'Dark Force Rising', ''],
				['a partial title', 'Dark Force', 'Timothy Zahn'],
			])('reviewed search with %s still returns the first hit', async (_l, title, author) => {
				serve([RIGHT, WRONG]);
				const res = await lookupCandidatesFor({ isbn: null, title, author });
				expect(res[source]).toMatchObject(right);
			});
		});
	}

	it('asks Open Library for the title and author fields', async () => {
		serve([RIGHT]);
		await strict('Dark Force Rising', ['Timothy Zahn']);
		const fields = urls.find((u) => u.pathname === '/search.json')?.searchParams.get('fields');
		expect(fields?.split(',')).toEqual(expect.arrayContaining(['title', 'author_name']));
	});

	const action = (name: string) =>
		readFileSync(resolve(__dirname, `../../admin/app/_actions/${name}.ts`), 'utf8');

	it('bulk fillEmpty passes mustMatch with the full author list', () => {
		const body = action('bulk').split('export async function fillEmpty')[1] ?? '';
		expect(body).toMatch(
			/lookupCandidatesFor\(\s*\{[^{}]*\},\s*\{\s*mustMatch:\s*\{\s*authors:\s*book\.author,?\s*\},?\s*\},?\s*\)/,
		);
	});

	it('the reviewed lookups stay lenient', () => {
		expect(action('lookup')).not.toMatch(/mustMatch/);
	});
});
