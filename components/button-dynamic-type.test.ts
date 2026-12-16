import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

// Labels scale with iOS Larger Text (no font-scale caps in the app). A fixed `height`
// keeps the pill at 52pt while the label wraps, so the overflow spills outside the fill.
// The pills must grow (`minHeight` + vertical padding) and the labels must wrap inside them.
function read(rel: string) {
	const path = resolve(__dirname, '..', rel);
	return existsSync(path) ? readFileSync(path, 'utf8') : '';
}

// Body of `key: { ... }` inside StyleSheet.create (style objects here have no nested braces).
function styleBlock(source: string, key: string) {
	return source.match(new RegExp(`\\n\\t${key}:\\s*\\{([^{}]*)\\}`))?.[1] ?? '';
}

function expectGrowingPill(block: string, minHeight = 52) {
	expect(block).not.toBe('');
	expect(block).toMatch(new RegExp(`\\bminHeight:\\s*${minHeight}\\b`));
	expect(block).not.toMatch(/(^|[\s,{])height:/);
	expect(block).toMatch(/\bpaddingVertical:\s*1[2-4]\b/);
}

function expectWrappingLabel(block: string) {
	expect(block).not.toBe('');
	expect(block).toMatch(/\bflexShrink:\s*1\b/);
	expect(block).toMatch(/\btextAlign:\s*'center'/);
}

describe('login buttons grow with Dynamic Type', () => {
	const source = read('app/(auth)/login.tsx');

	it('shared button style uses minHeight, not a fixed height', () => {
		expectGrowingPill(styleBlock(source, 'button'));
	});

	it.each(['appleButtonText', 'googleButtonText', 'devButtonText'])(
		'%s wraps inside the pill',
		(key) => {
			expectWrappingLabel(styleBlock(source, key));
		},
	);
});

describe('Find on Amazon pill grows with Dynamic Type', () => {
	const source = read('components/buy-on-amazon-button.tsx');

	it('button style uses minHeight, not a fixed height', () => {
		expectGrowingPill(styleBlock(source, 'button'));
	});

	it('label wraps inside the pill', () => {
		expectWrappingLabel(styleBlock(source, 'label'));
	});
});

describe('shelf-scan "Add N to Owned" button grows with Dynamic Type', () => {
	const source = read('components/shelf-scan-review.tsx');

	it('button style uses minHeight, not a fixed height', () => {
		expectGrowingPill(styleBlock(source, 'addButton'), 50);
	});

	it('label wraps inside the button', () => {
		expectWrappingLabel(styleBlock(source, 'addButtonText'));
	});

	it('the button and label render with these styles', () => {
		expect(source).toMatch(/<Pressable\s+style=\{\[\s*styles\.addButton,/);
		expect(source).toMatch(/<Text\s+style=\{\[\s*styles\.addButtonText,/);
	});

	it('keeps the label mounted while adding, so the button keeps its height', () => {
		expect(source).toMatch(
			/<Text\s+style=\{\[\s*styles\.addButtonText,\s*adding\s*&&\s*styles\.addLabelHidden,?\s*\]\}>/,
		);
		expect(styleBlock(source, 'addLabelHidden')).toMatch(/\bopacity:\s*0\b/);
		expect(source).toMatch(
			/\{adding\s*\?\s*\(\s*<ActivityIndicator\b[^>]*style=\{\s*StyleSheet\.absoluteFill\s*\}/,
		);
	});
});

describe('shelf-scan review header and footer stay on screen at large text', () => {
	const source = read('components/shelf-scan-review.tsx');

	function maxHeightPercent(key: string) {
		return Number(styleBlock(source, key).match(/\bmaxHeight:\s*'(\d+)%'/)?.[1] ?? Number.NaN);
	}

	// Each bar's wrapper (cap) followed by the ScrollView that holds its content.
	function bar(wrapper: string, content: string) {
		return source.match(
			new RegExp(
				`<View\\s+style=\\{[^>]*styles\\.${wrapper}\\b[^>]*>\\s*<ScrollView\\b([^>]*styles\\.${content}\\b[^>]*)>`,
			),
		)?.[1];
	}

	it('caps leave the list at least 20% of the screen', () => {
		const header = maxHeightPercent('headerBar');
		const footer = maxHeightPercent('footerBar');
		expect(header).toBeGreaterThan(0);
		expect(footer).toBeGreaterThan(0);
		expect(header + footer).toBeLessThanOrEqual(80);
	});

	it.each([
		['headerBar', 'header'],
		['footerBar', 'footer'],
	])('%s scrolls its content, without bouncing when it fits', (wrapper, content) => {
		const props = bar(wrapper, content);
		expect(props).toBeDefined();
		expect(props).toMatch(/contentContainerStyle=/);
		expect(props).toMatch(/alwaysBounceVertical=\{false\}/);
		// More than one scrollsToTop view breaks status-bar tap on the list.
		expect(props).toMatch(/scrollsToTop=\{false\}/);
	});

	it('both buttons sit inside the footer scroll view', () => {
		const start = source.indexOf('styles.footerBar');
		const end = source.indexOf('</ScrollView>', start);
		expect(start).toBeGreaterThan(0);
		const footer = source.slice(start, end);
		for (const part of ['styles.errorText', 'styles.addButton,', 'styles.startOver}']) {
			expect(footer).toContain(part);
		}
	});

	it('keeps the bottom inset inside the scroll content, so it cannot clip the link hit slop', () => {
		expect(source).toMatch(
			/contentContainerStyle=\{\[\s*styles\.footer,\s*\{\s*paddingBottom:\s*insets\.bottom \+ 16\s*\}/,
		);
	});
});
