import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

// At accessibility text sizes the login content is taller than the screen, so it must scroll.
const source = readFileSync(resolve(__dirname, '../app/(auth)/login.tsx'), 'utf8');

// Body of `key: { ... }` inside StyleSheet.create (style objects here have no nested braces).
function styleBlock(key: string) {
	return source.match(new RegExp(`\\n\\t${key}:\\s*\\{([^{}]*)\\}`))?.[1] ?? '';
}

const scrollTag = source.match(/<ScrollView\b([\s\S]*?)\n\t*>/)?.[1] ?? '';

describe('login scrolls when the text outgrows the screen', () => {
	it('wraps all the content in a ScrollView', () => {
		expect(source).toMatch(/import \{[^}]*\bScrollView\b[^}]*\} from 'react-native'/);
		const open = source.indexOf('<ScrollView');
		const close = source.indexOf('</ScrollView>');
		expect(open).toBeGreaterThan(-1);
		for (const part of ['styles.heroSection', 'styles.buttonStack', 'styles.legal']) {
			expect(source.indexOf(part)).toBeGreaterThan(open);
			expect(source.indexOf(part)).toBeLessThan(close);
		}
	});

	it('fills the screen when the content is short, and does not bounce', () => {
		expect(styleBlock('content')).toMatch(/\bflexGrow:\s*1\b/);
		expect(scrollTag).toMatch(/alwaysBounceVertical=\{false\}/);
	});

	it('puts the background on style; padding and insets on the content', () => {
		expect(scrollTag).toMatch(/\sstyle=\{styles\.container\}/);
		expect(styleBlock('container')).toMatch(/\bbackgroundColor:/);
		expect(styleBlock('container')).not.toMatch(/padding/);
		const content = scrollTag.match(/contentContainerStyle=\{([\s\S]*)\}/)?.[1] ?? '';
		expect(content).toMatch(/\bstyles\.content\b/);
		expect(content).toMatch(/paddingTop:\s*insets\.top\b/);
		expect(content).toMatch(/paddingBottom:\s*insets\.bottom\b/);
		expect(styleBlock('content')).toMatch(/\bpaddingHorizontal:\s*32\b/);
	});

	it('hero grows to fill but never shrinks below its content', () => {
		const hero = styleBlock('heroSection');
		expect(hero).toMatch(/\bflexGrow:\s*1\b/);
		expect(hero).toMatch(/\bflexShrink:\s*0\b/);
		expect(hero).not.toMatch(/\bflex:/);
	});

	it('covers the status bar so scrolled text does not run under the clock', () => {
		expect(source).toMatch(/styles\.statusBarCover,\s*\{\s*height:\s*insets\.top\s*\}/);
		expect(source.indexOf('styles.statusBarCover')).toBeGreaterThan(
			source.indexOf('</ScrollView>'),
		);
		const cover = styleBlock('statusBarCover');
		expect(cover).toMatch(/position:\s*'absolute'/);
		expect(cover).toMatch(/backgroundColor:\s*tokens\.surface\.background/);
	});
});
