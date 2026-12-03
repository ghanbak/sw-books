import { afterEach, describe, expect, it, vi } from 'vitest';
import { patchSchema } from '../book-schema';
import { isValidIsbn13 } from '../isbn';
import { lookupCandidatesFor } from '../sources/lookup';
import { type LookupBook, buildLookupPatch } from '../sources/lookup-selection';

// #537: lookups must keep 979-8 (US) ISBNs, which isEnglishIsbn rejects.

// star-wars-starfighter: both stored ISBNs are 979-8.
const MAIN = '9798217482207';
const OTHER_US = '9798217482214';
const ENGLISH = '9780593723456';

const FOREIGN = [
	['979-10 (France)', '9791000000015'],
	['979-11 (Korea)', '9791100000014'],
	['979-12 (Italy)', '9791220000017'],
	['979-0 (ISMN)', '9790000000001'],
] as const;

type Served = { ol?: string[]; gb?: string[] };

/** Serve the OL edition, OL search and Google Books responses for one work. */
function serve({ ol = [], gb = [] }: Served) {
	vi.stubGlobal('fetch', async (raw: string) => {
		const url = new URL(raw);
		if (url.host === 'www.googleapis.com') {
			const industryIdentifiers = gb.map((identifier) => ({ type: 'ISBN_13', identifier }));
			return Response.json({ items: [{ volumeInfo: { industryIdentifiers } }] });
		}
		if (url.pathname === '/search.json') return Response.json({ docs: [{ isbn: ol }] });
		if (url.pathname === '/works/OL1W/editions.json') {
			return Response.json({ entries: ol.map((isbn) => ({ isbn_13: [isbn] })) });
		}
		if (url.pathname.startsWith('/isbn/')) {
			return Response.json({ works: [{ key: '/works/OL1W' }] });
		}
		throw new Error(`unexpected fetch: ${url.pathname}`);
	});
}

const byIsbn = (isbn: string) => lookupCandidatesFor({ isbn, title: '', author: '' });
const bySearch = () =>
	lookupCandidatesFor({ isbn: null, title: 'Starfighter', author: 'Some Author' });

afterEach(() => vi.unstubAllGlobals());

describe('lookup keeps 979-8 ISBNs', () => {
	it('Open Library ISBN lookup keeps both, and the 978 edition', async () => {
		serve({ ol: [MAIN, OTHER_US, ENGLISH] });
		const { ol } = await byIsbn(MAIN);
		expect([...(ol.isbn ?? [])].sort()).toEqual([ENGLISH, MAIN, OTHER_US].sort());
	});

	it('Google Books ISBN lookup keeps the listed and the looked-up ISBN', async () => {
		serve({ gb: [OTHER_US, ENGLISH] });
		const { gb } = await byIsbn(MAIN);
		expect([...(gb.isbn ?? [])].sort()).toEqual([ENGLISH, MAIN, OTHER_US].sort());
	});

	it('Open Library title search keeps them', async () => {
		serve({ ol: [MAIN, OTHER_US, ENGLISH] });
		const { ol } = await bySearch();
		expect(ol.isbn).toEqual([MAIN, OTHER_US, ENGLISH]);
	});

	it('Google Books title search keeps them', async () => {
		serve({ gb: [MAIN, OTHER_US, ENGLISH] });
		const { gb } = await bySearch();
		expect(gb.isbn).toEqual([MAIN, OTHER_US, ENGLISH]);
	});

	it('folds a hyphenated 979-8 ISBN into its digits', async () => {
		serve({ gb: ['979-8-217-48220-7'] });
		const { gb } = await bySearch();
		expect(gb.isbn).toEqual([MAIN]);
	});
});

describe('lookup still drops other 979 values', () => {
	it.each(FOREIGN)('%s from every source', async (_label, isbn) => {
		expect(isValidIsbn13(isbn)).toBe(true);
		serve({ ol: [isbn, ENGLISH], gb: [isbn, ENGLISH] });
		const anchored = await byIsbn(ENGLISH);
		const searched = await bySearch();
		for (const candidate of [anchored.ol, anchored.gb, searched.ol, searched.gb]) {
			expect(candidate.isbn).toEqual([ENGLISH]);
		}
	});

	it('drops a 979-8 ISBN with a bad check digit', async () => {
		serve({ ol: ['9798217482208', ENGLISH] });
		const { ol } = await bySearch();
		expect(ol.isbn).toEqual([ENGLISH]);
	});
});

describe('Replace on a book whose main ISBN is 979-8', () => {
	const book: LookupBook = {
		cover_image: null,
		publisher: null,
		date_published: null,
		language: null,
		synopsis: null,
		format: [],
		isbn: [MAIN, OTHER_US],
		primary_isbn: MAIN,
	};

	it.each(['ol', 'gb'] as const)('keeps the main ISBN when %s lists it', async (source) => {
		// The 978 edition comes first, so a lost main ISBN would fall to it.
		const listed = [ENGLISH, MAIN, OTHER_US];
		serve({ ol: listed, gb: listed });
		const patch = buildLookupPatch(book, await byIsbn(MAIN), { isbn: source }, true);
		expect(patch.primary_isbn).toBe(MAIN);
		expect([...(patch.isbn ?? [])].sort()).toEqual([...listed].sort());
		expect(patchSchema.safeParse(patch).success).toBe(true);
	});
});
