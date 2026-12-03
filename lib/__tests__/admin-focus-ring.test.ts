// Regression guard for issue 498: admin keyboard focus rings must be solid (>= 3:1, WCAG
// 1.4.11). A 50%-alpha `ring-ring/50` blended over the dark surfaces measured about 2.3:1.
// The admin package can't be imported here (own toolchain, CI's app job has no
// admin/node_modules), so these tests read the source and the CSS tokens instead.
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { contrastRatio } from '../contrast';

const adminPath = (p: string) => resolve(__dirname, '../../admin', p);
const read = (p: string) => (existsSync(adminPath(p)) ? readFileSync(adminPath(p), 'utf-8') : '');

/** Any focus-visible ring colour with an alpha suffix, e.g. `focus-visible:ring-ring/50`. */
const ALPHA_FOCUS_RING = /focus-visible:ring-[a-z-]+\/\d+/;
const SOLID_RING = /(^|\s)focus-visible:ring-ring(\s|$)/;
const SOLID_DESTRUCTIVE_RING = /(^|\s)focus-visible:ring-destructive-text(\s|$)/;
const RING_WIDTH = /(^|\s)focus-visible:ring-2(\s|$)/;
const RING_OFFSET = /(^|\s)focus-visible:ring-offset-2(\s|$)/;

const buttonSrc = read('components/ui/button.tsx');

/** The base class string: the first string literal passed to `cva(`. */
function cvaBase(src: string): string {
	const m = src.match(/cva\(\s*"([^"]*)"/);
	if (!m) throw new Error('buttonVariants cva base not found');
	return m[1];
}

/** `{ name: "classes" }` entries of the `variant: { ... }` block. */
function variantClasses(src: string): Record<string, string> {
	const block = src.match(/variant:\s*\{([\s\S]*?)\n\s*\},/);
	if (!block) throw new Error('variant block not found');
	const out: Record<string, string> = {};
	for (const [, name, classes] of block[1].matchAll(/([\w-]+):\s*"([^"]*)"/g)) {
		out[name] = classes;
	}
	return out;
}

describe('buttonVariants focus ring', () => {
	it('button.tsx was found', () => {
		expect(buttonSrc.length).toBeGreaterThan(0);
	});

	const base = buttonSrc ? cvaBase(buttonSrc) : '';
	const variants = buttonSrc ? variantClasses(buttonSrc) : {};
	const names = ['default', 'destructive', 'outline', 'secondary', 'ghost', 'link'];

	it('parses every variant', () => {
		expect(Object.keys(variants).sort()).toEqual([...names].sort());
	});

	it.each(names)('%s: no alpha focus ring, solid 2px ring with offset', (name) => {
		const classes = `${base} ${variants[name] ?? ''}`;
		expect(classes).not.toMatch(ALPHA_FOCUS_RING);
		expect(classes).toMatch(RING_WIDTH);
		expect(classes).toMatch(RING_OFFSET);
		expect(classes).toMatch(name === 'destructive' ? SOLID_DESTRUCTIVE_RING : SOLID_RING);
	});
});

describe('other admin focus rings', () => {
	const files = [
		'components/ui/badge.tsx',
		'components/ui/checkbox.tsx',
		'components/ui/input.tsx',
		'components/ui/radio-group.tsx',
		'components/ui/scroll-area.tsx',
		'components/ui/select.tsx',
		'app/admin/books/[slug]/_components/diff-view.tsx',
		'app/admin/books/[slug]/_components/manual-fields-form.tsx',
	];

	it.each(files)('%s: found, no alpha focus ring, has a solid ring', (file) => {
		const src = read(file);
		expect(src.length, `${file} not found`).toBeGreaterThan(0);
		expect(src.match(new RegExp(ALPHA_FOCUS_RING, 'g')) ?? []).toEqual([]);
		expect(src).toMatch(/focus-visible:ring-(ring|destructive-text)(?![\w/-])/);
	});
});

// Issue 504: an `aria-invalid:ring-destructive/20` override (any variant, not just
// focus-visible:) won the ring colour on focused invalid fields at ~1.2:1.
/** Any alpha ring colour under any (or no) variant prefix; `ring-offset-*` excluded. */
const ANY_ALPHA_RING = /(?:^|[\s"'`:])ring-(?!offset-)[a-z-]+\/\d+/g;
const INVALID_FOCUS_RING = /(^|[\s"])aria-invalid:focus-visible:ring-destructive-text(\s|$|")/;
const INVALID_BORDER = /(^|[\s"])aria-invalid:border-destructive(\s|$|")/;

describe('alpha ring matcher', () => {
	it.each([
		'aria-invalid:ring-destructive/20',
		'dark:aria-invalid:ring-destructive/40',
		'data-[state=open]:ring-ring/50',
		'"ring-ring/50"',
	])('flags %s', (s) => {
		expect(s.match(ANY_ALPHA_RING)).not.toBeNull();
	});

	it.each([
		'focus-visible:ring-ring',
		'focus-visible:ring-offset-2',
		'focus-visible:ring-offset-background/50',
		'focus-visible:ring-[3px]',
		'aria-invalid:focus-visible:ring-destructive-text',
		'hover:bg-destructive/90',
	])('ignores %s', (s) => {
		expect(s.match(ANY_ALPHA_RING)).toBeNull();
	});
});

describe('aria-invalid focus ring', () => {
	const files = [
		'components/ui/badge.tsx',
		'components/ui/button.tsx',
		'components/ui/checkbox.tsx',
		'components/ui/input.tsx',
		'components/ui/radio-group.tsx',
		'components/ui/select.tsx',
	];

	it.each(files)('%s: no alpha ring colour under any variant', (file) => {
		const src = read(file);
		expect(src.length, `${file} not found`).toBeGreaterThan(0);
		expect(src.match(ANY_ALPHA_RING) ?? []).toEqual([]);
	});

	it.each(files)('%s: invalid border kept, solid destructive-text ring on focus', (file) => {
		const src = read(file);
		expect(src).toMatch(INVALID_BORDER);
		expect(src).toMatch(INVALID_FOCUS_RING);
	});
});

describe('focus ring tokens', () => {
	const css = read('app/globals.css');
	const token = (name: string) => {
		const m = css.match(new RegExp(`--${name}:\\s*(#[0-9a-fA-F]{6});`));
		if (!m) throw new Error(`--${name} not found`);
		return m[1];
	};

	it.each(['ring', 'destructive-text'])(
		'--%s is >= 3:1 against --background and --card',
		(ring) => {
			expect(contrastRatio(token(ring), token('background'))).toBeGreaterThanOrEqual(3);
			expect(contrastRatio(token(ring), token('card'))).toBeGreaterThanOrEqual(3);
		},
	);
});
