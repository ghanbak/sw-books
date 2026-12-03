// New-book form marks every invalid field at once and focuses the first in layout order
// (#523). The helpers are pure; the wiring is checked at the source (no DOM in this suite).
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { firstInvalidField } from '../../admin/lib/form-a11y';
import {
	NEW_BOOK_FIELD_ORDER,
	NEW_BOOK_LABELS,
	createSchema,
	newBookErrorMessage,
	newBookErrors,
	numOrNull,
} from '../book-schema';

function read(path: string): string {
	return readFileSync(resolve(__dirname, '../../admin', path), 'utf-8');
}

/** Source between two anchors, or '' when either is missing. */
function between(src: string, start: string, end: string): string {
	const from = src.indexOf(start);
	if (from < 0) return '';
	const to = src.indexOf(end, from + start.length);
	return to < 0 ? '' : src.slice(from, to);
}

const BASE = { title: 'X', slug: 'x', canon: 'Canon', type: 'Adult Novel' };
const ISSUE_INPUT = {
	...BASE,
	date_published: 'Nov 2020',
	cover_image: 'foo',
	series_order: numOrNull('1O'),
};

function failure(input: Record<string, unknown>) {
	const res = createSchema.safeParse(input);
	if (res.success) throw new Error('expected the input to be rejected');
	return res.error;
}

function errorsFor(input: Record<string, unknown>) {
	return newBookErrors(failure(input), input);
}

describe('newBookErrors', () => {
	it('reports all three errors for the #523 input', () => {
		expect(errorsFor(ISSUE_INPUT)).toEqual({
			series_order: 'Enter a whole number',
			date_published: 'expected YYYY-MM-DD',
			cover_image: 'expected an http(s) URL',
		});
	});

	it('the exported order picks the first invalid field on the page', () => {
		const errors = errorsFor(ISSUE_INPUT);
		expect(Object.keys(errors)[0]).toBe('cover_image'); // schema order, not layout
		expect(firstInvalidField(errors, NEW_BOOK_FIELD_ORDER)).toBe('series_order');
	});

	it('marks a missing title and slug', () => {
		const errors = errorsFor({ ...BASE, title: '', slug: '' });
		expect(errors.title).toBe('Title is required');
		expect(errors.slug).toMatch(/^Enter a slug/);
	});

	it('names no database column in its messages', () => {
		const inputs = [
			ISSUE_INPUT,
			{ ...BASE, isbn: ['1'], primary_isbn: '2', timeline_order: Number.NaN },
			{ ...BASE, primary_isbn: '9780345391803' },
		];
		for (const input of inputs) {
			for (const message of Object.values(errorsFor(input))) {
				expect(message).not.toMatch(/[a-z]_[a-z]|isbn\[\]|NaN/);
			}
		}
	});

	it('reports the Primary ISBN mismatch together with other errors', () => {
		const errors = errorsFor({
			...ISSUE_INPUT,
			isbn: ['9780345391803'],
			primary_isbn: '9780306406157',
		});
		expect(Object.keys(errors).sort()).toEqual([
			'cover_image',
			'date_published',
			'primary_isbn',
			'series_order',
		]);
		expect(errors.primary_isbn).toBe('Must be one of the ISBNs');
	});

	it('does not add a Primary ISBN error when the ISBNs are fine', () => {
		const isbns = { isbn: ['0345391802'], primary_isbn: '978-0-345-39180-3' };
		expect(errorsFor({ ...ISSUE_INPUT, ...isbns }).primary_isbn).toBeUndefined();
	});
});

function serverMessage(input: Record<string, unknown>) {
	const errors = errorsFor(input);
	return newBookErrorMessage(errors, firstInvalidField(errors, NEW_BOOK_FIELD_ORDER));
}

describe('newBookErrorMessage (server)', () => {
	it('names the first field on the page by its visible label', () => {
		expect(serverMessage(ISSUE_INPUT)).toBe('Series #: Enter a whole number');
	});

	it('falls back when no known field failed', () => {
		expect(serverMessage({ ...BASE, canon: 'x' })).toBe('Invalid book');
	});

	it('handles input that is not an object', () => {
		const res = createSchema.safeParse(null);
		expect(res.success || newBookErrors(res.error, null)).toBeTypeOf('object');
	});
});

describe('new-book-form wiring', () => {
	const form = read('app/admin/books/new/_components/new-book-form.tsx');
	const save = between(form, 'function save(', '\n\treturn (');
	const invalid = between(save, 'if (!parsed.success) {', 'return;');
	const slugTaken = between(save, "'SLUG_TAKEN'", 'return;');
	const search = between(form, '{/* Search */}', '{/* Form */}');
	const layout = between(form, '{/* Form */}', '<Button onClick={save}');

	it('finds every slice', () => {
		for (const slice of [save, invalid, slugTaken, search, layout]) expect(slice).not.toBe('');
	});

	it('marks and focuses every field in render order, under its visible label', () => {
		const rendered = [
			...layout.matchAll(
				/<Field\s+label="([^"]+)"\s+error=\{errors\.(\w+)\}>[\s\S]*?\{\.\.\.control\(\s*'(\w+)',\s*id\s*\)\}[\s\S]*?<\/Field>/g,
			),
		];
		expect(rendered.map((m) => m[2])).toEqual([...NEW_BOOK_FIELD_ORDER]);
		for (const [, label, error, control] of rendered) {
			expect(control).toBe(error);
			expect(label.startsWith(NEW_BOOK_LABELS[error as keyof typeof NEW_BOOK_LABELS])).toBe(true);
		}
	});

	it('the search box carries no errors', () => {
		expect(search).not.toMatch(/errors|control\(/);
	});

	it('control() and Field link the error to the input', () => {
		const control = between(form, 'const control = ', '});');
		expect(control).toMatch(/'data-field':\s*field/);
		expect(control).toMatch(/'aria-invalid':\s*errors\[field\]\s*\?\s*true\s*:\s*undefined/);
		expect(control).toMatch(
			/'aria-describedby':\s*errors\[field\]\s*\?\s*`\$\{id\}-error`\s*:\s*undefined/,
		);
		expect(form).toMatch(/<p\s+id=\{`\$\{id\}-error`\}/);
	});

	it('save() validates with createSchema, marks every field, then focuses the first', () => {
		expect(save).toMatch(/createSchema\.safeParse\(\s*input\s*\)/);
		expect(invalid).toMatch(/showErrors\(\s*newBookErrors\(\s*parsed\.error,\s*input\s*\)\s*\)/);
		const show = between(form, 'function showErrors(', '\n\t}');
		expect(show).toMatch(/flushSync\(\s*\(\)\s*=>\s*setErrors\(/);
		expect(show).toMatch(/firstInvalidField\(\s*\w+,\s*NEW_BOOK_FIELD_ORDER\s*\)/);
		expect(show.indexOf('flushSync(')).toBeLessThan(show.indexOf('.focus('));
	});

	it('SLUG_TAKEN lands on the slug field', () => {
		expect(slugTaken).toMatch(/showErrors\(\s*\{\s*slug:\s*res\.error\.message\s*\}\s*\)/);
		expect(slugTaken).not.toContain('toast');
	});

	it('editing a field clears its error', () => {
		expect(between(form, 'function set<', '\n\t}')).toMatch(/clearErrors\(/);
		expect(between(form, 'function prefill(', '\n\t}')).toMatch(/clearErrors\(/);
		expect(layout).toMatch(/clearErrors\(\s*\['slug'\]\s*\)/);
	});

	it('createBook keeps the server check and words it with newBookErrorMessage', () => {
		const action = between(
			read('app/_actions/books.ts'),
			'export async function createBook(',
			'\n}\n',
		);
		expect(action).toMatch(/createSchema\.safeParse\(\s*raw\s*\)/);
		expect(action).toMatch(/newBookErrors\(\s*parsed\.error,\s*raw\s*\)/);
		expect(action).toMatch(/firstInvalidField\(\s*errors,\s*NEW_BOOK_FIELD_ORDER\s*\)/);
		expect(action).toMatch(/newBookErrorMessage\(\s*errors,\s*first\s*\)/);
		expect(action).not.toContain('firstIssueMessage');
	});
});
