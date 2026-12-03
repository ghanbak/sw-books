import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

import { blend, contrastRatio, relativeLuminance } from '@/lib/contrast';

const ADMIN = resolve(__dirname, '../admin');
const css = readFileSync(join(ADMIN, 'app/globals.css'), 'utf-8');

/** Value of a custom property inside the first `:root { … }` block of the admin stylesheet. */
function token(name: string): string {
	const root = /:root\s*\{([\s\S]*?)\n\}/.exec(css)?.[1] ?? '';
	const value = new RegExp(`--${name}:\\s*([^;]+);`).exec(root)?.[1]?.trim();
	if (!value) throw new Error(`--${name} not found in :root`);
	return value;
}

describe('contrastRatio', () => {
	it('matches the WCAG reference points', () => {
		expect(relativeLuminance('#000000')).toBe(0);
		expect(relativeLuminance('#ffffff')).toBeCloseTo(1, 10);
		expect(contrastRatio('#000000', '#ffffff')).toBeCloseTo(21, 10);
		expect(contrastRatio('#777777', '#777777')).toBe(1);
		expect(contrastRatio('#ffffff', '#767676')).toBeCloseTo(4.54, 2);
	});

	it('is symmetric', () => {
		expect(contrastRatio('#c0392b', '#0a0a0c')).toBe(contrastRatio('#0a0a0c', '#c0392b'));
	});

	it('blends an alpha tint over an opaque base', () => {
		expect(blend('#ffffff', 0.5, '#000000')).toBe('#808080');
		expect(blend('#c0392b', 0, '#1a1a1e')).toBe('#1a1a1e');
	});
});

describe('admin destructive text token', () => {
	const text = token('destructive-text');
	const fill = token('destructive');
	const background = token('background');
	const card = token('card');

	it('the fill token is too dark for text (why the text token exists)', () => {
		expect(contrastRatio(fill, background)).toBeLessThan(4.5);
		expect(contrastRatio(fill, card)).toBeLessThan(4.5);
	});

	it('meets 4.5:1 on background, card, and the destructive tints used behind it', () => {
		const surfaces = {
			background,
			card,
			secondary: token('secondary'),
			'destructive/10 on background': blend(fill, 0.1, background),
			'destructive/10 on card': blend(fill, 0.1, card),
			'destructive/15 on background': blend(fill, 0.15, background),
			'destructive/15 on card': blend(fill, 0.15, card),
		};
		for (const [name, surface] of Object.entries(surfaces)) {
			expect(
				contrastRatio(text, surface),
				`${text} on ${name} (${surface})`,
			).toBeGreaterThanOrEqual(4.5);
		}
	});

	it('is declared identically under .dark and exposed as a Tailwind colour', () => {
		expect(css).toMatch(/\.dark\s*\{[\s\S]*?--destructive-text:\s*#ef6b5e;/);
		expect(css).toContain('--color-destructive-text: var(--destructive-text);');
	});

	it('admin text never uses the fill token (text-destructive) outside shadcn ui primitives', () => {
		const offenders: string[] = [];
		const walk = (dir: string) => {
			for (const entry of readdirSync(dir)) {
				if (entry === 'node_modules' || entry === '.next' || entry === 'ui') continue;
				const p = join(dir, entry);
				if (statSync(p).isDirectory()) walk(p);
				else if (
					/\.(tsx?|css)$/.test(entry) &&
					/(?<![\w-])text-destructive(?![\w/-])/.test(readFileSync(p, 'utf-8'))
				)
					offenders.push(p.slice(ADMIN.length + 1));
			}
		};
		for (const dir of ['app', 'components', 'lib']) walk(join(ADMIN, dir));
		expect(offenders).toEqual([]);
	});
});

/** `rgba(255, 255, 255, a)` → alpha, or null when the value is not white-with-alpha. */
function whiteAlpha(value: string | null): number | null {
	const m = /^rgba\(\s*255\s*,\s*255\s*,\s*255\s*,\s*([\d.]+)\s*\)$/.exec(value ?? '');
	return m?.[1] ? Number(m[1]) : null;
}

/** Like `token`, but returns null instead of throwing so a missing token is an assertion failure. */
function maybeToken(name: string): string | null {
	const root = /:root\s*\{([\s\S]*?)\n\}/.exec(css)?.[1] ?? '';
	return new RegExp(`--${name}:\\s*([^;]+);`).exec(root)?.[1]?.trim() ?? null;
}

/** First className string passed to `cn(` after `data-slot="<slot>"` in a shadcn primitive. */
function slotClassName(file: string, slot: string): string | null {
	const src = readFileSync(join(ADMIN, file), 'utf-8');
	const at = src.indexOf(`data-slot="${slot}"`);
	if (at === -1) return null;
	return /cn\(\s*"([^"]*)"/.exec(src.slice(at))?.[1] ?? null;
}

describe('admin unchecked control border (WCAG 1.4.11)', () => {
	const background = token('background');
	const card = token('card');
	const inputAlpha = whiteAlpha(token('input'));
	const borderAlpha = whiteAlpha(maybeToken('control-border'));

	it('--control-border is white-with-alpha in :root', () => {
		expect(
			borderAlpha,
			'expected --control-border: rgba(255, 255, 255, a) in :root',
		).not.toBeNull();
	});

	it('composites to ≥ 3:1 over the dark bg-input/30 fill on background and card', () => {
		expect(inputAlpha).not.toBeNull();
		for (const [name, surface] of Object.entries({ background, card })) {
			// dark:bg-input/30 → white at (input alpha × 0.3) under the border (background-clip: border-box).
			const fill = blend('#ffffff', (inputAlpha ?? 0) * 0.3, surface);
			const border = blend('#ffffff', borderAlpha ?? 0, fill);
			expect(contrastRatio(border, surface), `border vs ${name}`).toBeGreaterThanOrEqual(3);
			expect(contrastRatio(border, fill), `border vs fill on ${name}`).toBeGreaterThanOrEqual(3);
		}
	});

	it('is declared identically under .dark and exposed as a Tailwind colour', () => {
		const dark = /\.dark\s*\{([\s\S]*?)\n\}/.exec(css)?.[1] ?? '';
		const darkValue = /--control-border:\s*([^;]+);/.exec(dark)?.[1]?.trim() ?? null;
		expect(darkValue).not.toBeNull();
		expect(darkValue).toBe(maybeToken('control-border'));
		expect(css).toContain('--color-control-border: var(--control-border);');
	});

	it('leaves --input unchanged', () => {
		expect(token('input')).toBe('rgba(255, 255, 255, 0.12)');
	});

	for (const [file, slot] of [
		['components/ui/checkbox.tsx', 'checkbox'],
		['components/ui/radio-group.tsx', 'radio-group-item'],
	] as const) {
		it(`${slot} outlines with border-control-border, not border-input`, () => {
			const cls = slotClassName(file, slot);
			expect(cls, `className for data-slot="${slot}" in ${file}`).not.toBeNull();
			const classes = (cls ?? '').split(/\s+/);
			expect(classes).toContain('border-control-border');
			expect(classes).not.toContain('border-input');
			// State classes stay as they were.
			expect(classes).toContain('focus-visible:border-ring');
			expect(classes).toContain('aria-invalid:border-destructive');
			expect(classes).toContain('dark:bg-input/30');
		});
	}
});
