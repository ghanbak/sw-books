import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

import { bookHeaderBlur, scrolledHeaderBlur } from './header-blur';

describe('header blur by platform version', () => {
	it.each([
		['iOS 16.4', { OS: 'ios', Version: '16.4' }, 'regular', 'regular'],
		['iOS 18.4', { OS: 'ios', Version: '18.4' }, 'regular', 'regular'],
		['iOS 26.0', { OS: 'ios', Version: '26.0' }, undefined, 'none'],
		// Android's Version is the API level, so it must not be read as an iOS version.
		['Android (API 24)', { OS: 'android', Version: 24 }, undefined, 'none'],
		['Android (API 36)', { OS: 'android', Version: 36 }, undefined, 'none'],
	])('%s', (_name, platform, tab, book) => {
		expect(scrolledHeaderBlur(platform)).toBe(tab);
		expect(bookHeaderBlur(platform)).toBe(book);
	});
});

// Vitest is node-only (no render tests), so assert the wiring in source, inside each header's
// own options block.
function source(rel: string): string {
	return readFileSync(resolve(__dirname, '..', rel), 'utf8');
}

describe.each(['archives', 'library', 'search'])('%s tab header', (tab) => {
	const options =
		source(`app/(tabs)/${tab}/_layout.tsx`).match(/screenOptions=\{\{([\s\S]*?)\n\s*\}\}/)?.[1] ??
		'';

	it('finds the options block', () => {
		expect(options).toContain('headerLargeTitle: true');
	});

	it('takes the scrolled blur from the helper', () => {
		expect(options).toMatch(/\bheaderBlurEffect:\s*scrolledHeaderBlur\(\s*Platform,?\s*\)/);
	});

	it('is transparent on iOS', () => {
		expect(options).toMatch(/\bheaderTransparent:\s*Platform\.OS === 'ios'/);
	});
});

describe('book detail header', () => {
	const screen = source('app/book/[id].tsx');
	const options = screen.match(/<Stack\.Screen\s+options=\{\{([\s\S]*?)\n\s*\}\}\s*\/>/)?.[1] ?? '';

	it('finds the options block', () => {
		expect(options).toContain('headerLargeTitle: false');
	});

	it('takes the scrolled blur from the helper', () => {
		expect(options).toMatch(/\bheaderBlurEffect:\s*bookHeaderBlur\(\s*Platform,?\s*\)/);
	});

	it('stays transparent at rest so the hologram glow is not cut off', () => {
		expect(options).toMatch(/\bheaderLargeStyle:\s*\{\s*backgroundColor:\s*'transparent',?\s*\}/);
	});

	it('keeps the ScrollView outside a wrapper View, so the bar tracks its scroll', () => {
		// Everything from the page's root element to its ScrollView.
		const root =
			screen.match(
				/\n\treturn \(\n\t\t(<(?:(?!<ScrollView\b)[\s\S])*<Stack\.Screen\b(?:(?!<ScrollView\b)[\s\S])*)<ScrollView\b/,
			)?.[1] ?? '';
		expect(root).toContain('<FavoriteHeaderButton');
		expect(root).toMatch(/^<>/);
		expect(root).not.toMatch(/<View\b/);
	});
});
