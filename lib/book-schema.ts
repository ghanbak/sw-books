import { z } from 'zod';
import { normalizeSourcedIsbn } from './isbn';
import type { Database } from './types';

/**
 * Server-side validation for admin catalog writes (`patchBook` / `createBook`
 * via the `@app/book-schema` alias), plus the pure helpers the book page's
 * manual-edit form uses to build a patch. Lives in root `lib/` so Vitest can
 * cover it (the admin package has no test runner).
 */

type BookRow = Database['public']['Tables']['books']['Row'];

/** Mirror the `books.canon` / `books.type` CHECK constraints. */
export const CANON_VALUES = ['Canon', 'Legends'] as const;
export const TYPE_VALUES = ['Adult Novel', 'YA Novel', 'Middle Grade Novel'] as const;

const DATE = z
	.string()
	.regex(/^\d{4}-\d{2}-\d{2}$/, 'expected YYYY-MM-DD')
	.nullable();

/** http(s) only; `z.url` alone also accepts javascript:, data:, ftp: … */
const COVER_URL = z.url({ protocol: /^https?$/, error: 'expected an http(s) URL' }).nullable();

export const INVALID_ISBN_MESSAGE = 'expected a valid ISBN-10 or ISBN-13';

export const PRIMARY_ISBN_MISMATCH = 'primary_isbn must be one of isbn[]';

/**
 * One ISBN as typed → bare ISBN-13, the only form the app scanner's exact
 * `.contains('isbn', [isbn])` can match. Same checksum rule as the scanner;
 * strips only hyphens/spaces so stray text can't collapse into a valid digit run.
 */
const ISBN = z.string().transform((raw, ctx) => {
	const isbn13 = normalizeSourcedIsbn(raw.trim());
	if (isbn13 === null) {
		ctx.addIssue({ code: 'custom', message: `${INVALID_ISBN_MESSAGE}, got "${raw}"` });
		return z.NEVER;
	}
	return isbn13;
});

/** ISBN list, normalized then deduped (an ISBN-10 and its ISBN-13 collapse). */
const ISBN_LIST = z.array(ISBN).transform((list) => [...new Set(list)]);

/** Shared field rules — patch and create derive from these so they never drift. */
export const bookFields = {
	title: z.string().min(1),
	author: z.array(z.string().trim().min(1, 'author names cannot be empty')),
	cover_image: COVER_URL,
	publisher: z.string().nullable(),
	date_published: DATE,
	language: z.string().nullable(),
	format: z.array(z.string()),
	synopsis: z.string().nullable(),
	isbn: ISBN_LIST,
	primary_isbn: ISBN.nullable(),
	canon: z.enum(CANON_VALUES),
	type: z.enum(TYPE_VALUES),
	era: z.string().nullable(),
	series_name: z.string().nullable(),
	series_order: z.number().int().nullable(),
	timeline_order: z.number().nullable(),
};

/**
 * Patch-only: an edit may change authors but never clear them all (the
 * manual form's empty Author field would otherwise write `author: []`).
 * `createSchema` still allows `[]`; the seed/CSV path doesn't use these schemas.
 */
export const AUTHOR_REQUIRED_MESSAGE = 'at least one author is required';

export const patchSchema = z
	.object({ ...bookFields, author: bookFields.author.min(1, AUTHOR_REQUIRED_MESSAGE) })
	.partial()
	// Lenient: a patch may omit isbn while setting primary_isbn (partial update).
	// Runs on the normalized values, so '0345391802' matches '978-0-345-39180-3'.
	.refine((p) => !p.isbn || !p.primary_isbn || p.isbn.includes(p.primary_isbn), {
		message: PRIMARY_ISBN_MISMATCH,
		path: ['primary_isbn'],
	});

export type BookPatchInput = z.input<typeof patchSchema>;

/**
 * Create schema: title/slug/canon/type required; arrays default to [] (DB
 * NOT NULL); nullable scalars default to null. The primary_isbn refine is
 * STRICT here (unlike patch): a non-null primary_isbn must be a member of a
 * populated isbn[].
 */
export const createSchema = z
	.object({
		...bookFields,
		slug: z
			.string()
			.regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'slug must be kebab-case (a-z, 0-9, hyphens)'),
		author: bookFields.author.default([]),
		isbn: ISBN_LIST.default([]),
		format: z.array(z.string()).default([]),
		cover_image: COVER_URL.default(null),
		publisher: z.string().nullable().default(null),
		date_published: DATE.default(null),
		language: z.string().nullable().default(null),
		synopsis: z.string().nullable().default(null),
		primary_isbn: ISBN.nullable().default(null),
		era: z.string().nullable().default(null),
		series_name: z.string().nullable().default(null),
		series_order: z.number().int().nullable().default(null),
		timeline_order: z.number().nullable().default(null),
	})
	.refine((d) => d.primary_isbn == null || d.isbn.includes(d.primary_isbn), {
		message: PRIMARY_ISBN_MISMATCH,
		path: ['primary_isbn'],
	});

export type BookCreateInput = z.input<typeof createSchema>;

/** First issue as `field: message`, so the admin can tell which field failed. */
export function firstIssueMessage(error: z.ZodError, fallback: string): string {
	const issue = error.issues[0];
	if (!issue) return fallback;
	const field = issue.path.map(String).join('.');
	return field ? `${field}: ${issue.message}` : issue.message;
}

/** Every issue keyed by its top-level field (first message wins). */
export function issuesByField(error: z.ZodError): Partial<Record<string, string>> {
	const out: Partial<Record<string, string>> = {};
	for (const issue of error.issues) {
		const key = String(issue.path[0] ?? '');
		if (!(key in out)) out[key] = issue.message;
	}
	return out;
}

/**
 * New-book numeric input: blank → null. Anything else becomes a number, so
 * non-numeric input arrives as NaN and `createSchema` rejects it instead of
 * clearing the field.
 */
export function numOrNull(value: string): number | null {
	const t = value.trim();
	return t ? Number(t) : null;
}

// ---------------------------------------------------------------------------
// Manual edit form (book page)

/** Columns hand-editable on `/admin/books/[slug]`. */
export const MANUAL_FIELDS = [
	'title',
	'author',
	'cover_image',
	'synopsis',
	'publisher',
	'date_published',
	'era',
	'series_name',
	'series_order',
	'timeline_order',
	'canon',
	'type',
] as const;
export type ManualField = (typeof MANUAL_FIELDS)[number];

export type ManualBook = Pick<BookRow, ManualField>;
/** Raw input values; author is `;`/`,`-separated like the CSV. */
export type ManualDraft = Record<ManualField, string>;

const NUMBER_FIELDS = new Set<ManualField>(['series_order', 'timeline_order']);

export function splitList(value: string): string[] {
	return value
		.split(/[;,]/)
		.map((s) => s.trim())
		.filter(Boolean);
}

/** The draft a form starts from: the row's current values as strings. */
export function draftFromBook(book: ManualBook): ManualDraft {
	const draft = {} as ManualDraft;
	for (const f of MANUAL_FIELDS) {
		const v = book[f];
		draft[f] = f === 'author' ? (book.author ?? []).join('; ') : v == null ? '' : String(v);
	}
	return draft;
}

function draftValue(field: ManualField, raw: string): unknown {
	const t = raw.trim();
	if (field === 'author') return splitList(t);
	// Title and the enums are NOT NULL: pass '' through so validation rejects it.
	if (field === 'title' || field === 'canon' || field === 'type') return t;
	if (t === '') return null;
	// Non-numeric input becomes NaN, which the schema rejects instead of clearing.
	if (NUMBER_FIELDS.has(field)) return Number(t);
	return t;
}

function sameValue(a: unknown, b: unknown): boolean {
	if (Array.isArray(a) && Array.isArray(b)) {
		return a.length === b.length && a.every((v, i) => v === b[i]);
	}
	return a === b;
}

/**
 * Patch of only the fields the draft changed: trims text, `''` → null for
 * nullable columns, author split on `;`/`,`. Validate the result with
 * `patchSchema` (client for inline errors, server in `patchBook`).
 */
export function manualEditPatch(book: ManualBook, draft: ManualDraft): Record<string, unknown> {
	const patch: Record<string, unknown> = {};
	for (const f of MANUAL_FIELDS) {
		const next = draftValue(f, draft[f]);
		const current = f === 'author' ? (book.author ?? []) : (book[f] ?? null);
		if (!sameValue(next, current)) patch[f] = next;
	}
	return patch;
}

// ---------------------------------------------------------------------------
// New-book form (/admin/books/new, #523)

/** Visible label of each field, without its hint. Canon/Type are fixed lists and can't fail. */
export const NEW_BOOK_LABELS = {
	title: 'Title',
	slug: 'Slug',
	author: 'Author',
	series_name: 'Series name',
	series_order: 'Series #',
	timeline_order: 'Timeline',
	era: 'Era',
	publisher: 'Publisher',
	date_published: 'Published',
	language: 'Language',
	isbn: 'ISBNs',
	primary_isbn: 'Primary ISBN',
	format: 'Formats',
	cover_image: 'Cover image URL',
	synopsis: 'Synopsis',
} as const;

export type NewBookField = keyof typeof NEW_BOOK_LABELS;
export type NewBookErrors = Partial<Record<string, string>>;

/** Layout order (row by row on the two-column grid): the first invalid one gets focus. */
export const NEW_BOOK_FIELD_ORDER = [
	'title',
	'slug',
	'author',
	'series_name',
	'series_order',
	'timeline_order',
	'era',
	'publisher',
	'date_published',
	'language',
	'isbn',
	'primary_isbn',
	'format',
	'cover_image',
	'synopsis',
] as const satisfies readonly NewBookField[];

/** Plain wording where the schema's own message is technical. */
const MESSAGES: NewBookErrors = {
	title: 'Title is required',
	slug: 'Enter a slug: lowercase letters, numbers and single hyphens',
	series_order: 'Enter a whole number',
	timeline_order: 'Enter a number',
};

const PRIMARY_MISMATCH = 'Must be one of the ISBNs';

/**
 * Zod skips the "Primary ISBN is one of the ISBNs" rule while another field is invalid,
 * so check that pair on its own or it would only show up on the next save.
 */
function primaryIsbnError(input: unknown): string | undefined {
	const { isbn, primary_isbn } = (input ?? {}) as Record<string, unknown>;
	const probe = { title: 'x', slug: 'x', canon: 'Canon', type: 'Adult Novel' };
	const res = createSchema.safeParse({ ...probe, isbn, primary_isbn });
	return res.success ? undefined : issuesByField(res.error).primary_isbn;
}

/** Every `createSchema` error on `input`, keyed by field and worded for the form. */
export function newBookErrors(error: z.ZodError, input: unknown): NewBookErrors {
	const out = issuesByField(error);
	for (const field of Object.keys(out)) out[field] = MESSAGES[field] ?? out[field];
	const primary = primaryIsbnError(input);
	if (primary) out.primary_isbn = primary === PRIMARY_ISBN_MISMATCH ? PRIMARY_MISMATCH : primary;
	return out;
}

/** `Label: message` for a server response; `field` is the first invalid one in layout order. */
export function newBookErrorMessage(errors: NewBookErrors, field: NewBookField | null): string {
	return field ? `${NEW_BOOK_LABELS[field]}: ${errors[field]}` : 'Invalid book';
}
