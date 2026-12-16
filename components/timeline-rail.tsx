import * as Haptics from 'expo-haptics';
import { SymbolView } from 'expo-symbols';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
	type AccessibilityActionEvent,
	Pressable,
	StyleSheet,
	View,
	useWindowDimensions,
} from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
	runOnJS,
	useAnimatedStyle,
	useSharedValue,
	withTiming,
} from 'react-native-reanimated';

import { Text } from '@/components/ui/text';
import { tokens } from '@/constants/tokens';
import { cappedVerticalHitSlop, slopBoundsStyle } from '@/lib/tap-target';
import {
	RAIL_PITCH,
	type TimelineGroup,
	clampIndex,
	indexAtScreenX,
	railPagerSync,
	railTranslateX,
} from '@/lib/timeline';
import {
	type MediaKind,
	TIMELINE_ANCHORS,
	layoutAnchorPills,
	truncateAnchorTitle,
} from '@/lib/timeline-anchors';
import {
	PILL_MAX_FONT_SCALE,
	type PillMetrics,
	pillMetrics,
	pillScale,
} from '@/lib/timeline-pill-scale';
import {
	RAIL_A11Y_ACTIONS,
	RAIL_A11Y_LABEL,
	pillOnScreen,
	railA11yStep,
} from '@/lib/timeline-rail-a11y';

// Pill sizes here are the 1x ones; pillMetrics grows them with the system text size.
// One stacked row of marker pills, and the gap between the lowest row and the notches.
const PILL_ROW_H = 22;
const STEM_GAP = 4;
const PILL_H = 18;
// Pressable pills get a 44pt hit area without moving anything (rows stay 22pt apart, so
// it has to overlap the row above). The bottom slop stops at the slot edge (half the 4pt
// gap to the row below, and STEM_GAP clear of the rail, which renders later and so keeps
// its touches); the top takes the rest. Higher rows hit-test first (zIndex: row), so a
// pill's top slop only claims space the pill stacked over it doesn't.
// cappedVerticalHitSlop caps its top side; flipped here so the capped side faces down.
const PILL_INSET = (PILL_ROW_H - PILL_H) / 2;
const PILL_CAPPED_SLOP = cappedVerticalHitSlop(PILL_H, PILL_INSET);
const PILL_VERTICAL_SLOP = { top: PILL_CAPPED_SLOP.bottom, bottom: PILL_CAPPED_SLOP.top };

/**
 * The notch rail beneath the Timeline hero. One tick per year-with-books, evenly
 * spaced (index-spaced, not to-scale — gaps between dates can be millennia). The
 * active group's tick is tall + blue and carries the date label; the row is
 * translated so the active tick stays centered as you page.
 *
 * The rail is also the timeline's fast-navigation surface: tap a notch to jump to it,
 * or drag to scrub continuously (one selection haptic per date crossed).
 */
export function TimelineRail({
	groups,
	activeIndex,
	width,
	onJump,
}: {
	groups: TimelineGroup[];
	activeIndex: number;
	width: number;
	/** Jump the pager to a page — fired when the user taps or scrubs the rail. */
	onJump: (page: number) => void;
}) {
	const count = groups.length;

	const translateX = useSharedValue(railTranslateX(width, activeIndex));
	// True while the finger owns the rail. Written on the UI thread, read on both.
	const scrubbing = useSharedValue(false);
	const startTx = useSharedValue(0);
	// Last group the scrub crossed — coalesces haptics + pager scrolls to one per crossing.
	const lastGroup = useSharedValue(activeIndex);
	// The group the rail is driving the pager toward. While set (and not yet reflected in
	// activeIndex), the paging effect must not write translateX — otherwise a late
	// viewability callback from a scrub-driven scroll yanks the rail back (the jitter the
	// scrubbing flag alone can't prevent, since it clears before that callback lands).
	const pendingIndex = useRef<number | null>(null);
	const [isScrubbing, setIsScrubbing] = useState(false);
	// Which "+N" marker pill (same-date set) is fanned out, if any.
	const [expandedKey, setExpandedKey] = useState<string | null>(null);
	// What the rail SHOWS (active notch, date label, which markers get names). Mirrors the
	// scrub/tap target immediately — the pager's viewability callback lags behind a drag, so
	// following activeIndex alone left the label frozen on the starting date until release.
	const [targetIndex, setTargetIndex] = useState<number | null>(null);
	// Fallback for the pendingIndex guard: if the pager never reports the scrub target (it
	// landed elsewhere), hand control back to the pager instead of freezing the rail.
	const settleTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
	const [resync, setResync] = useState(0);
	useEffect(
		() => () => {
			if (settleTimer.current) clearTimeout(settleTimer.current);
		},
		[],
	);
	const shownIndex = targetIndex ?? activeIndex;
	const active = groups[shownIndex];

	// Paging mode: follow the pager, unless the finger (or a pending scrub target) owns the rail.
	// biome-ignore lint/correctness/useExhaustiveDependencies: `resync` is a deliberate re-run trigger (the settle fallback bumps it to make the rail follow the pager again).
	useEffect(() => {
		if (scrubbing.value) return;
		// Hold the rail while the pager catches up to a pending target; re-center once it does
		// (a tap only drives the pager, so this is what centers the tapped notch).
		const sync = railPagerSync(pendingIndex.current, activeIndex, width);
		if (sync.translateX === null) return;
		if (pendingIndex.current !== null) setTargetIndex(null);
		pendingIndex.current = sync.pendingIndex;
		lastGroup.value = activeIndex;
		translateX.value = withTiming(sync.translateX, { duration: 220 });
	}, [activeIndex, width, translateX, scrubbing, lastGroup, resync]);

	// Drive the pager to a group (JS thread): remember the target, buzz, scroll.
	const driveTo = useCallback(
		(index: number) => {
			const group = groups[index];
			if (!group) return;
			pendingIndex.current = index;
			setTargetIndex(index);
			// Re-armed on every crossing; fires once the scrub has been quiet for a moment.
			if (settleTimer.current) clearTimeout(settleTimer.current);
			settleTimer.current = setTimeout(() => {
				if (scrubbing.value || pendingIndex.current === null) return;
				pendingIndex.current = null;
				setTargetIndex(null);
				setResync((n) => n + 1); // re-run the paging effect: follow the pager again
			}, 600);
			Haptics.selectionAsync();
			onJump(group.firstPage);
		},
		[groups, onJump, scrubbing],
	);

	// Rail travel limits — keep the first and last notch reachable, nothing beyond.
	const maxTx = railTranslateX(width, 0);
	const minTx = railTranslateX(width, Math.max(0, count - 1));
	const centerX = width / 2;

	const pan = Gesture.Pan()
		.onBegin(() => {
			scrubbing.value = true;
			runOnJS(setExpandedKey)(null);
			startTx.value = translateX.value;
			runOnJS(setIsScrubbing)(true);
		})
		.onUpdate((e) => {
			const next = startTx.value + e.translationX;
			translateX.value = Math.min(Math.max(next, minTx), maxTx);
			// Clamp the DERIVED index too — rounding at a clamped extreme can otherwise land
			// outside [0, count-1] and throw inside scrollToIndex.
			const g = clampIndex(Math.round(indexAtScreenX(centerX, translateX.value)), count);
			if (g !== lastGroup.value) {
				lastGroup.value = g;
				runOnJS(driveTo)(g);
			}
		})
		.onEnd(() => {
			// Snap the rail to the notch that ended up centered, and make sure the pager agrees.
			const g = clampIndex(Math.round(indexAtScreenX(centerX, translateX.value)), count);
			translateX.value = withTiming(railTranslateX(width, g), { duration: 160 });
			lastGroup.value = g;
			runOnJS(driveTo)(g);
		})
		.onFinalize(() => {
			scrubbing.value = false;
			runOnJS(setIsScrubbing)(false);
		});

	// Tap a notch to jump straight to it.
	const tap = Gesture.Tap().onEnd((e) => {
		const g = clampIndex(Math.round(indexAtScreenX(e.x, translateX.value)), count);
		runOnJS(driveTo)(g);
	});

	// VoiceOver / TalkBack swipe up/down: step one date, moving the rail like a scrub would.
	const onAccessibilityAction = (e: AccessibilityActionEvent) => {
		const next = railA11yStep(e.nativeEvent.actionName, shownIndex, count);
		if (next === null) return;
		translateX.value = withTiming(railTranslateX(width, next), { duration: 160 });
		lastGroup.value = next;
		driveTo(next);
	};

	const rowStyle = useAnimatedStyle(() => ({
		transform: [{ translateX: translateX.value }],
	}));

	// Film/TV marker pills on the same index-spaced axis as the notches, riding the one
	// shared translateX. Stacked into rows where they'd overlap (see layoutAnchorPills);
	// the layout is date-independent, so pills don't reshuffle while scrubbing.
	// Sized by the capped text scale, so a label never outgrows its pill.
	const { fontScale } = useWindowDimensions();
	const scale = pillScale(fontScale);
	const metrics = useMemo(() => pillMetrics(scale, PILL_H, PILL_ROW_H), [scale]);
	const PILL_SLOT_W = metrics.slotW;
	const anchorLayout = useMemo(
		() => layoutAnchorPills(TIMELINE_ANCHORS, groups, scale),
		[groups, scale],
	);
	const expanded = anchorLayout.pills.find((p) => p.key === expandedKey);
	// The expanded set stacks upward from its pill's row, so it may need more height.
	const anchorRows = Math.max(
		anchorLayout.rows,
		expanded ? expanded.row + expanded.members.length : 0,
	);

	return (
		<View style={styles.wrap}>
			<View style={styles.ticksBlock}>
				{/* Pills float upward from the notches into the empty space under the cover, so
				    the stack costs no layout height; each has a stem down to its date. */}
				<View
					pointerEvents="box-none"
					style={[styles.anchorsArea, { height: anchorRows * metrics.rowH + STEM_GAP }]}
				>
					<Animated.View pointerEvents="box-none" style={[styles.anchorRow, rowStyle]}>
						{/* Stems first, then pills, so a stem never draws over a neighboring pill. */}
						{anchorLayout.pills.map((p) => (
							<View
								key={`stem-${p.key}`}
								pointerEvents="none"
								style={[
									styles.stem,
									{ left: p.x - 0.5, height: p.row * metrics.rowH + STEM_GAP + 1 },
								]}
							/>
						))}
						{anchorLayout.pills.map((p) =>
							p === expanded ? null : (
								<MarkerPill
									key={p.key}
									metrics={metrics}
									x={p.x}
									row={p.row}
									kind={p.kind}
									label={p.label}
									onScreen={pillOnScreen(p.x, shownIndex, width, PILL_SLOT_W / 2)}
									onPress={p.members.length > 1 ? () => setExpandedKey(p.key) : undefined}
									accessibilityLabel={
										p.members.length > 1
											? `${p.members[0]?.title} and ${p.members.length - 1} more. Shows all.`
											: p.label
									}
								/>
							),
						)}
						{/* The fanned-out set draws last (on top) on a darker pill, first member on the
						    original row and the rest stacked above it. Tap any of them to fold it back. */}
						{expanded?.members.map((m, i) => (
							<MarkerPill
								key={`expanded-${m.kind}-${m.title}`}
								metrics={metrics}
								x={expanded.x}
								row={expanded.row + i}
								kind={m.kind}
								label={truncateAnchorTitle(m.title)}
								raised
								onScreen={pillOnScreen(expanded.x, shownIndex, width, PILL_SLOT_W / 2)}
								onPress={() => setExpandedKey(null)}
								accessibilityLabel={`${m.title}. Collapses the list.`}
							/>
						))}
					</Animated.View>
				</View>
				<GestureDetector gesture={Gesture.Race(pan, tap)}>
					<View
						style={styles.ticksWindow}
						accessible
						accessibilityRole="adjustable"
						accessibilityLabel={RAIL_A11Y_LABEL}
						accessibilityValue={active ? { text: active.label } : undefined}
						accessibilityActions={RAIL_A11Y_ACTIONS}
						onAccessibilityAction={onAccessibilityAction}
					>
						<Animated.View
							style={[styles.row, rowStyle]}
							accessibilityElementsHidden
							importantForAccessibility="no-hide-descendants"
						>
							{groups.map((g, i) => (
								<View key={g.order} style={styles.slot}>
									<View style={i === shownIndex ? styles.tickActive : styles.tick} />
								</View>
							))}
						</Animated.View>
					</View>
				</GestureDetector>
			</View>
			{/* Hidden from screen readers: the rail already announces this date as its value. */}
			{active && (
				<Text
					style={[styles.label, isScrubbing && styles.labelScrubbing]}
					accessibilityElementsHidden
					importantForAccessibility="no-hide-descendants"
				>
					{active.label}
				</Text>
			)}
		</View>
	);
}

function MarkerPill({
	metrics,
	x,
	row,
	kind,
	label,
	raised,
	onScreen,
	onPress,
	accessibilityLabel,
}: {
	metrics: PillMetrics;
	x: number;
	row: number;
	kind: MediaKind;
	label: string;
	/** Drawn above other pills (an expanded set) — more opaque so it reads over them. */
	raised?: boolean;
	/**
	 * False when the rail has carried this pill off screen: it drops out of the screen-reader
	 * focus order (from `pillOnScreen`, keyed to the date the rail shows).
	 */
	onScreen: boolean;
	onPress?: () => void;
	accessibilityLabel: string;
}) {
	const { hitSlop: PILL_HIT_SLOP, slotHit } = metrics;
	return (
		<View
			pointerEvents="box-none"
			accessibilityElementsHidden={!onScreen}
			importantForAccessibility={onScreen ? 'auto' : 'no-hide-descendants'}
			style={[
				styles.pillSlot,
				// Native hit-testing drops touches outside the slot before the pill's hitSlop
				// applies, so a pressable pill's slot grows by the same slop (net zero layout).
				{ width: metrics.slotW, height: metrics.rowH },
				onPress && styles.pillSlotHit,
				onPress && slotHit,
				{ left: x - metrics.slotW / 2, bottom: row * metrics.rowH + STEM_GAP, zIndex: row },
			]}
		>
			<Pressable
				onPress={onPress}
				disabled={!onPress}
				hitSlop={onPress ? PILL_HIT_SLOP : 6}
				accessibilityRole={onPress ? 'button' : 'text'}
				accessibilityLabel={accessibilityLabel}
				style={({ pressed }) => [
					styles.pill,
					{ height: metrics.pillH, borderRadius: metrics.pillH / 2 },
					raised && styles.pillRaised,
					pressed && styles.pillPressed,
				]}
			>
				<SymbolView
					name={kind === 'film' ? 'film' : 'tv'}
					size={metrics.icon}
					tintColor={tokens.text.secondary}
					weight="semibold"
				/>
				<Text
					style={styles.pillLabel}
					numberOfLines={1}
					maxFontSizeMultiplier={PILL_MAX_FONT_SCALE}
				>
					{label}
				</Text>
			</Pressable>
		</View>
	);
}

const styles = StyleSheet.create({
	wrap: {
		paddingVertical: 12,
		alignItems: 'center',
		gap: 8,
	},
	ticksWindow: {
		width: '100%',
		height: 32,
		overflow: 'hidden',
		justifyContent: 'center',
	},
	ticksBlock: {
		width: '100%',
	},
	// Film/TV marker pills: sit directly on top of the notches (bottom: 100% of ticksBlock) and
	// grow upward over the pager's empty space instead of taking layout height.
	anchorsArea: {
		position: 'absolute',
		left: 0,
		right: 0,
		bottom: '100%',
	},
	anchorRow: {
		position: 'absolute',
		left: 0,
		top: 0,
		bottom: 0,
	},
	stem: {
		position: 'absolute',
		bottom: 0,
		width: 1,
		backgroundColor: tokens.rail.anchorStem,
	},
	// Fixed-width slot centered on the marker's x; the pill centers itself inside it, so
	// no measurement pass is needed to center a pill of unknown width.
	pillSlot: {
		position: 'absolute',
		height: PILL_ROW_H,
		alignItems: 'center',
		justifyContent: 'center',
	},
	pillSlotHit: {
		...slopBoundsStyle(PILL_VERTICAL_SLOP),
		height: PILL_ROW_H + PILL_VERTICAL_SLOP.top + PILL_VERTICAL_SLOP.bottom,
	},
	pill: {
		flexDirection: 'row',
		alignItems: 'center',
		gap: 3,
		height: PILL_H,
		paddingHorizontal: 6,
		maxWidth: '100%',
		backgroundColor: tokens.rail.anchorPill,
	},
	pillRaised: {
		backgroundColor: tokens.rail.anchorPillRaised,
	},
	pillPressed: {
		opacity: 0.6,
	},
	pillLabel: {
		flexShrink: 1,
		fontSize: 10,
		fontWeight: '600',
		color: tokens.text.secondary,
	},
	row: {
		position: 'absolute',
		left: 0,
		flexDirection: 'row',
		alignItems: 'center',
	},
	slot: {
		width: RAIL_PITCH,
		alignItems: 'center',
	},
	// Inactive ticks are the rail's visible track, so they need 3:1 (WCAG 1.4.11).
	tick: {
		width: 3,
		height: 12,
		borderRadius: 2,
		backgroundColor: tokens.text.tertiary,
	},
	tickActive: {
		width: 4,
		height: 28,
		borderRadius: 2,
		backgroundColor: tokens.accent.primary,
	},
	label: {
		fontSize: 13,
		// Fixed to fit the scrubbing size: a growing label would resize the pager above it,
		// which rebuilds the 3D stage (new device + shader compile) mid-scrub.
		lineHeight: 22,
		fontWeight: '600',
		color: tokens.text.secondary,
		fontVariant: ['tabular-nums'],
	},
	// Emphasized while scrubbing so the date you're landing on is easy to read mid-drag.
	labelScrubbing: {
		fontSize: 17,
		color: tokens.text.primary,
	},
});
