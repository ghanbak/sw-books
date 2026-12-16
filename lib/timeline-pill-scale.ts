/**
 * Dynamic Type sizing for the Timeline rail's film/TV marker pills. Pure so the numbers
 * unit-test in the node vitest env.
 */

import { cappedVerticalHitSlop, slopBoundsStyle } from '@/lib/tap-target';

/**
 * Largest text scale the pills follow, used for the layout math and as the label's
 * `maxFontSizeMultiplier` (they must agree, or text outgrows its pill). Set by the space
 * under the cover: the pill stack floats over the pager, and above this it reaches the art.
 */
export const PILL_MAX_FONT_SCALE = 1.5;

/** Widest pill label slot at 1x, for the longest (24-char) label. */
const SLOT_W = 180;
/** ~Line height of the 10pt label, and the least space kept above plus below it. */
const LABEL_LINE_H = 12;
const LABEL_PAD_V = 2;
const ICON = 10;

/** The scale pills lay out at. Never below 1x: smaller text keeps the default pill size. */
export function pillScale(fontScale: number): number {
	return Math.min(Math.max(fontScale, 1), PILL_MAX_FONT_SCALE);
}

/**
 * Pill sizes at `scale` (from `pillScale`), grown from the 1x `pillH` / `rowH`. Height adds
 * only what the taller text line needs, so the stack stays clear of the cover art. The hit
 * area stays 44pt: the bottom slop ends at the slot edge and the top takes the rest.
 */
export function pillMetrics(scale: number, pillH: number, rowH: number) {
	const height = Math.max(pillH, Math.ceil(LABEL_LINE_H * scale + LABEL_PAD_V));
	const row = height + (rowH - pillH);
	// cappedVerticalHitSlop caps its top side; flipped here so the capped side faces down.
	const capped = cappedVerticalHitSlop(height, (row - height) / 2);
	const slop = { top: capped.bottom, bottom: capped.top };
	return {
		pillH: height,
		rowH: row,
		slotW: Math.ceil(SLOT_W * scale),
		icon: ICON * scale,
		hitSlop: { ...slop, left: 6, right: 6 },
		slotHit: { ...slopBoundsStyle(slop), height: row + slop.top + slop.bottom },
	};
}

export type PillMetrics = ReturnType<typeof pillMetrics>;
