// The admin's Local/Production DB target switch must be named for its checked state,
// so "on" reads as Production (#493). Its old name listed both targets, so "off" said
// nothing about where writes go. Read from source: importing admin UI pulls deps CI's
// root install doesn't have, and vitest runs in node with no DOM.
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const FILE = resolve(__dirname, '../../admin/app/admin/books/_components/db-target-switch.tsx');

// A missing file reads as empty so it fails on the assertions below.
const src = existsSync(FILE) ? readFileSync(FILE, 'utf8') : '';

/** Opening tag of the first `<Switch …/>`; props are `{…}` expressions without `>`. */
const switchTag = /<Switch\b((?:[^>{]|\{[^}]*\})*)\/>/.exec(src)?.[1] ?? '';

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Text content of the element carrying `id={<expr>}` or `id="<value>"`. */
function labelText(ref: { expr?: string; literal?: string }): string {
	const id = ref.literal
		? `id="${escapeRe(ref.literal)}"`
		: String.raw`id=\{\s*${escapeRe(ref.expr ?? '')}\s*\}`;
	const el = new RegExp(String.raw`<(\w+)\b[^>]*\b${id}[^>]*>([\s\S]*?)</\1>`).exec(src);
	return el?.[2].trim() ?? '';
}

/** The switch's accessible name as authored: aria-labelledby target text, else aria-label. */
function accessibleName(): string {
	const by = /\baria-labelledby=(?:"([^"]+)"|\{\s*([^}]+?)\s*\})/.exec(switchTag);
	if (by) return labelText({ literal: by[1], expr: by[2] });
	return /\baria-label="([^"]*)"/.exec(switchTag)?.[1] ?? '';
}

describe('DbTargetSwitch accessible name (#493)', () => {
	it('the Switch JSX is found', () => {
		expect(src.length).toBeGreaterThan(0);
		expect(switchTag).toMatch(/\bchecked=\{\s*isProd\s*\}/);
	});

	it('the checked state is Production', () => {
		expect(src).toMatch(/const isProd = current === 'prod'/);
		expect(switchTag).toMatch(/\bonCheckedChange=\{\s*toggle\s*\}/);
		expect(src).toMatch(/const next: DbTarget = checked \? 'prod' : 'local'/);
	});

	it('the name names the checked state (Production)', () => {
		expect(accessibleName()).toMatch(/production/i);
	});

	it('the name does not list both targets', () => {
		const name = accessibleName();
		expect(name).not.toMatch(/local/i);
		expect(name).not.toMatch(/between/i);
	});

	it('does not set both aria-label and aria-labelledby', () => {
		const both = /\baria-label=/.test(switchTag) && /\baria-labelledby=/.test(switchTag);
		expect(both).toBe(false);
	});

	it('keeps the visible Local and Production text', () => {
		expect(src).toMatch(/>\s*Local\s*</);
		expect(src).toMatch(/>\s*Production\s*</);
	});
});
