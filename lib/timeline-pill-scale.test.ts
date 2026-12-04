import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

import type { Book } from '@/lib/hooks';
import { MIN_TAP_TARGET } from '@/lib/tap-target';
import { groupBooksByYear } from '@/lib/timeline';
import { TIMELINE_ANCHORS, estimatePillWidth, layoutAnchorPills } from '@/lib/timeline-anchors';
import { PILL_MAX_FONT_SCALE, pillMetrics, pillScale } from '@/lib/timeline-pill-scale';

// The rail's 1x sizes (pinned in tap-target-usage.test.ts).
const PILL_H = 18;
const ROW_H = 22;
const STEM_GAP = 4;

// Upper bound on the label font's average glyph advance at 10pt, below PILL_CHAR_W so the
// estimate must keep headroom at every scale.
const REAL_CHAR_W = 5.6;

function book(timeline_order: number): Book {
	return {
		id: `b${timeline_order}`,
		title: `b${timeline_order}`,
		author: [],
		series_order: null,
		timeline_order,
	} as unknown as Book;
}

const groupsFor = (orders: number[]) => groupBooksByYear(orders.map(book)).groups;
// Two rails for the real anchors: a notch per year, and the catalog-like case where only
// the anchors' own dates have notches (pills as close together as they can get).
const RAILS = {
	'a notch per year': groupsFor(Array.from({ length: 300 }, (_, i) => i - 232)),
	'only anchor dates': groupsFor(TIMELINE_ANCHORS.map((a) => a.timeline_order)),
};

const SCALES = [1, 1.12, 1.24, 1.35, PILL_MAX_FONT_SCALE];

describe('pillScale', () => {
	it('follows the text size between 1x and the cap', () => {
		expect(pillScale(0.82)).toBe(1);
		expect(pillScale(1)).toBe(1);
		expect(pillScale(1.35)).toBe(1.35);
		expect(pillScale(3.57)).toBe(PILL_MAX_FONT_SCALE);
	});
});

describe('1x is unchanged', () => {
	it('keeps the pill sizes and hit area', () => {
		expect(pillMetrics(1, PILL_H, ROW_H)).toEqual({
			pillH: 18,
			rowH: 22,
			slotW: 180,
			icon: 10,
			hitSlop: { top: 24, bottom: 2, left: 6, right: 6 },
			slotHit: expect.objectContaining({ height: 48, marginTop: -24, marginBottom: -2 }),
		});
	});

	it('keeps the width estimate and the layout', () => {
		expect(estimatePillWidth('X'.repeat(24), 1)).toBeCloseTo(164.2);
		for (const groups of Object.values(RAILS)) {
			expect(layoutAnchorPills(TIMELINE_ANCHORS, groups, 1)).toEqual(
				layoutAnchorPills(TIMELINE_ANCHORS, groups),
			);
		}
	});
});

describe.each(SCALES)('pills at %sx', (scale) => {
	const m = pillMetrics(scale, PILL_H, ROW_H);

	it('is tall enough for its line of text', () => {
		expect(m.pillH).toBeGreaterThanOrEqual(12 * scale + 2);
		expect(m.rowH - m.pillH).toBe(4);
	});

	it('keeps a 44pt hit area that stops at the slot edge', () => {
		expect(m.pillH + m.hitSlop.top + m.hitSlop.bottom).toBe(MIN_TAP_TARGET);
		expect(m.hitSlop.bottom).toBe((m.rowH - m.pillH) / 2);
		expect(m.slotHit.height - m.slotHit.paddingTop - m.slotHit.paddingBottom).toBe(m.rowH);
	});

	it.each(Object.entries(RAILS))('fits every label, with no overlap in a row (%s)', (_, groups) => {
		const { pills, rows } = layoutAnchorPills(TIMELINE_ANCHORS, groups, scale);
		for (const p of pills) {
			const real = 12 + 3 + m.icon + p.label.length * REAL_CHAR_W * scale;
			expect(real, p.label).toBeLessThan(estimatePillWidth(p.label, scale));
			expect(estimatePillWidth(p.label, scale), p.label).toBeLessThanOrEqual(m.slotW);
		}
		for (let r = 0; r < rows; r++) {
			const row = pills.filter((p) => p.row === r).sort((a, b) => a.x - b.x);
			for (let i = 1; i < row.length; i++) {
				const [a, b] = [row[i - 1], row[i]];
				if (!a || !b) continue;
				const gap =
					b.x -
					estimatePillWidth(b.label, scale) / 2 -
					(a.x + estimatePillWidth(a.label, scale) / 2);
				expect(gap, `${a.label} / ${b.label}`).toBeGreaterThanOrEqual(5.999);
			}
		}
	});

	it('keeps every expanded member label inside the slot', () => {
		for (const a of TIMELINE_ANCHORS) {
			expect(estimatePillWidth(a.title, scale), a.title).toBeLessThanOrEqual(m.slotW);
		}
	});
});

describe('cover clearance at the cap', () => {
	it('keeps the tallest stack (4 rows) under the cover on an iPhone 17 Pro at AX5', () => {
		const { rowH, pillH } = pillMetrics(PILL_MAX_FONT_SCALE, PILL_H, ROW_H);
		const top = 4 * rowH + STEM_GAP - (rowH - pillH) / 2;
		// Cover bottom to rail top: (532 - 330) / 2 + 12, with the AX5 date label taking 57pt.
		expect(top).toBeLessThan(113);
	});
});

// Vitest is node-only (no render tests), so the wiring is asserted in source.
describe('timeline-rail wiring', () => {
	const src = readFileSync(resolve(__dirname, '..', 'components/timeline-rail.tsx'), 'utf8');
	const pill = src.match(/function MarkerPill\([\s\S]*?\n\}\n/)?.[0] ?? '';

	it('derives the metrics and the layout from the capped text scale', () => {
		expect(src).toMatch(/\{\s*fontScale\s*\}\s*=\s*useWindowDimensions\(\)/);
		expect(src).toMatch(/scale\s*=\s*pillScale\(\s*fontScale\s*\)/);
		expect(src).toMatch(/pillMetrics\(\s*scale,\s*PILL_H,\s*PILL_ROW_H\s*\)/);
		expect(src).toMatch(
			/layoutAnchorPills\(\s*TIMELINE_ANCHORS,\s*groups,\s*scale\s*\),\s*\[\s*groups,\s*scale\s*\]/,
		);
		expect(src).toMatch(/PILL_SLOT_W\s*=\s*metrics\.slotW/);
		expect(src).toMatch(/anchorRows\s*\*\s*metrics\.rowH/);
		expect(src).toMatch(/p\.row\s*\*\s*metrics\.rowH/);
		expect(src.match(/metrics=\{\s*metrics\s*\}/g)).toHaveLength(2);
	});

	it('caps the label with the same constant and scales the pill', () => {
		expect(pill).toMatch(/maxFontSizeMultiplier=\{\s*PILL_MAX_FONT_SCALE\s*\}/);
		expect(pill).toMatch(/size=\{\s*metrics\.icon\s*\}/);
		expect(pill).toMatch(/height:\s*metrics\.pillH/);
		expect(pill).toMatch(/width:\s*metrics\.slotW,\s*height:\s*metrics\.rowH/);
		expect(pill).toMatch(/x\s*-\s*metrics\.slotW\s*\/\s*2/);
		expect(pill).toMatch(/row\s*\*\s*metrics\.rowH\s*\+\s*STEM_GAP/);
		expect(pill).toMatch(/hitSlop:\s*PILL_HIT_SLOP,\s*slotHit\s*\}\s*=\s*metrics/);
		// After the 1x style, so it wins.
		expect(pill).toMatch(/onPress\s*&&\s*styles\.pillSlotHit,\s*onPress\s*&&\s*slotHit/);
	});
});
