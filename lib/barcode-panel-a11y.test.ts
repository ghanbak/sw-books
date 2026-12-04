import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

import { detailRowLabel } from '@/lib/book-a11y';

// #499: the scanner's not-found panel speaks the scanned ISBN digit by digit.
describe('scanned ISBN label (#499)', () => {
	it('spaces a 13-digit ISBN', () => {
		expect(detailRowLabel('ISBN', '9780345339683', { isbn: true })).toBe(
			'ISBN, 9 7 8 0 3 4 5 3 3 9 6 8 3',
		);
	});

	it('spaces an ISBN-10 ending in X', () => {
		expect(detailRowLabel('ISBN', '080442957X', { isbn: true })).toBe('ISBN, 0 8 0 4 4 2 9 5 7 X');
	});
});

// Source-level wiring: the panel must consume the helper, not just have it exist.
const panel = readFileSync(
	resolve(__dirname, '..', 'components', 'barcode-scan-panel.tsx'),
	'utf8',
);
const notFound =
	panel.match(/\{result\.type === 'not_found' && \(([\s\S]*?)\n\s*<\/View>\s*\)\}/)?.[1] ?? '';
const isbnLine =
	notFound.match(/<Text\s(?:(?!<Text\s)[\s\S])*?styles\.messageIsbn[\s\S]*?<\/Text>/)?.[0] ?? '';

describe('not-found panel wiring (#499)', () => {
	it('finds the not-found block and only that block', () => {
		expect(notFound).toContain('Not in the Archive');
		expect(notFound).not.toContain('Invalid Barcode');
		expect(isbnLine).not.toBe('');
	});

	it('imports the shared helper', () => {
		expect(panel).toMatch(/import\s*\{[^}]*\bdetailRowLabel\b[^}]*\}\s*from\s*'@\/lib\/book-a11y'/);
	});

	it('labels the ISBN line with spaced digits', () => {
		expect(isbnLine).toMatch(
			/accessibilityLabel=\{\s*detailRowLabel\(\s*'ISBN'\s*,\s*result\.isbn\s*,\s*\{\s*isbn:\s*true\s*,?\s*\}\s*,?\s*\)\s*\}/,
		);
	});

	it('keeps the visible text unchanged', () => {
		expect(isbnLine).toMatch(/>\s*ISBN: \{result\.isbn\}\s*<\/Text>/);
	});
});
