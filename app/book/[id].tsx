import { Link, Stack, useIsPreview, useLocalSearchParams, useRouter } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Platform, ScrollView, StyleSheet, View, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { BookDetailSkeleton } from '@/components/book-detail-skeleton';
import { BookDetailToolbar } from '@/components/book-detail-toolbar';
import { BuyOnAmazonButton } from '@/components/buy-on-amazon-button';
import { EmptyState } from '@/components/empty-state';
import { EnrichmentSection } from '@/components/enrichment/enrichment-section';
import { ErrorState } from '@/components/error-state';
import { HoloFace, NoCoverText } from '@/components/holo-cover';
import { HoloStage, type StageBook, type StageFace } from '@/components/holo-stage';
import { Card, CardTitle } from '@/components/ui/card';
import { Text } from '@/components/ui/text';
import { tokens } from '@/constants/tokens';
import { buildAmazonSearchUrl } from '@/lib/amazon';
import { detailRowLabel } from '@/lib/book-a11y';
import { enrichmentSlot } from '@/lib/book-enrichment-slot';
import { getCoverColor } from '@/lib/cover';
import { bookHeaderBlur } from '@/lib/header-blur';
import { RIG_HEIGHT, RIG_LIFT } from '@/lib/holo3d/pager';
import { useHoloStatus } from '@/lib/holo3d/status';
import type { Book } from '@/lib/hooks';
import { useBookEnrichment, useBooks, useUserBooks } from '@/lib/hooks';
import { displayIsbn } from '@/lib/isbn';
import { labelColumnLayout } from '@/lib/label-column';
import { formatPublishedDate } from '@/lib/published-date';
import { createRequestGuard } from '@/lib/request-guard';
import { supabase } from '@/lib/supabase';
import { eraLabel } from '@/lib/timeline';
import { isUuid } from '@/lib/uuid';
import { parseTimeline } from '@/lib/wookieepedia/enrichment-display';

/** Detail hero card width (points); the 3D rig and the fallback face are sized from it. */
const HERO_CARD_W = 200;
/** Detail row label column at default text size (points); see `DetailRow`. */
const DETAIL_LABEL_WIDTH = 80;
/** Detail row icon size and the spacer that stands in for a missing icon (points). */
const DETAIL_ICON_SIZE = 14;

export default function BookDetailScreen() {
	const { id } = useLocalSearchParams<{ id: string }>();
	// `books.id` is a uuid: anything else (a slug deep link, a typo) is not-found, no request.
	const validId = isUuid(id);
	const { books } = useBooks();
	const cached = useMemo(
		() => (validId ? (books.find((b) => b.id === id) ?? null) : null),
		[books, id, validId],
	);
	const [book, setBook] = useState<Book | null>(cached);
	const [loading, setLoading] = useState(validId && !cached);
	const [failed, setFailed] = useState(false);
	const [requests] = useState(createRequestGuard);
	const insets = useSafeAreaInsets();
	const router = useRouter();
	// In a long-press peek the header isn't shown and navigation.setOptions is a warning no-op,
	// so skip the screen options and toolbars there.
	const isPreview = useIsPreview();
	// Separate from the catalog cache: enrichment rows are large and never embedded in the list query.
	const { status, enrichment, fromCache, retry: retryEnrichment } = useBookEnrichment(id);
	const amazonUrl = book ? buildAmazonSearchUrl(displayIsbn(book)) : null;

	const fetchBook = useCallback(async () => {
		const isCurrent = requests.begin();
		setFailed(false);
		if (!validId) {
			setBook(null);
			setLoading(false);
			return;
		}
		setLoading(true);
		const { data, error: fetchError } = await supabase
			.from('books')
			.select('*')
			.eq('id', id)
			.maybeSingle();
		if (!isCurrent()) return;
		if (fetchError) {
			// Raw Postgres text stays in the log; the error state shows its generic copy.
			console.warn('[book] fetch failed:', fetchError.message);
			setFailed(true);
			setBook(null);
		} else {
			setBook(data);
		}
		setLoading(false);
	}, [id, validId, requests]);

	useEffect(() => {
		// Use the catalog cache when available; only hit the network on cache miss.
		if (cached) {
			setBook(cached);
			setFailed(false);
			setLoading(false);
		} else {
			fetchBook();
		}
		// Unmount, an id change, or the catalog landing: drop any in-flight result.
		return () => requests.cancel();
	}, [cached, fetchBook, requests]);

	if (loading) {
		return <BookDetailSkeleton />;
	}

	if (failed) {
		return <ErrorState title="Couldn't load this book" onRetry={fetchBook} />;
	}

	if (!book) {
		return (
			<EmptyState
				message="If an item does not appear in our records, it does not exist."
				style={styles.notFound}
			/>
		);
	}

	const publishedDate = formatPublishedDate(book.date_published);
	const isbns = book.isbn ?? [];
	// The enrichment Timeline card replaces the Details "Timeline" row when it's shown.
	const showsEnrichmentTimeline = parseTimeline(enrichment?.timeline_notes).length > 0;
	const slot = enrichmentSlot(status, enrichment);

	// A fragment, not a wrapper View: below iOS 26 the bar only leaves its transparent at-rest look
	// if UIKit finds the page's ScrollView, and it didn't find it inside a full-screen View.
	return (
		<>
			{isPreview ? null : (
				<Stack.Screen
					options={{
						// No native large title: the book title is drawn in the body, so a large-title
						// row here was just an empty band (a big gap above the title) with an opaque
						// background that cut off the cover's hologram glow.
						headerLargeTitle: false,
						// The root stack gives every screen an opaque large-title background, and
						// react-native-screens applies it to the bar's *scroll-edge* appearance — so at
						// rest (scrolled to top) it painted a solid band that cut off the cover's glow.
						// Transparent here, which also drops the blur at rest. Once content scrolls under
						// the bar, iOS 26+ draws its own soft scroll-edge effect; older iOS gets a material.
						headerLargeStyle: { backgroundColor: 'transparent' },
						headerBlurEffect: bookHeaderBlur(Platform),
						headerShadowVisible: false,
						title: '',
						headerBackTitle: 'Back',
					}}
				/>
			)}
			{isPreview ? null : <FavoriteHeaderButton bookId={book.id} />}

			<ScrollView
				style={styles.container}
				contentContainerStyle={[styles.content, { paddingBottom: 96 + insets.bottom }]}
				contentInsetAdjustmentBehavior="automatic"
			>
				{/* Title + author byline */}
				<Text style={styles.title} accessibilityRole="header">
					{book.title}
				</Text>
				<Text style={styles.author}>{book.author.join(', ')}</Text>

				{/* Hologram cover (3D WebGPU stage; static HoloFace until its first frame / fallback) */}
				<DetailHero book={book} />

				{/* Synopsis */}
				{book.synopsis && <Text style={styles.synopsis}>{book.synopsis}</Text>}

				{/* Find on Amazon — now below the summary */}
				{amazonUrl && (
					<View style={styles.amazon}>
						<BuyOnAmazonButton url={amazonUrl} />
					</View>
				)}

				{/* Wookieepedia enrichment: Timeline, Characters, source + attribution.
				    A failed fetch with nothing cached gets an inline Retry instead of vanishing. */}
				{slot.kind === 'content' ? (
					<EnrichmentSection
						enrichment={slot.enrichment}
						fromCache={fromCache}
						onSeeAllCharacters={() =>
							router.push({ pathname: '/characters/[id]', params: { id: book.id } })
						}
					/>
				) : slot.kind === 'error' ? (
					<ErrorState
						variant="inline"
						title="Couldn't load Wookieepedia details"
						onRetry={retryEnrichment}
						style={styles.enrichmentError}
					/>
				) : null}

				{/* Details */}
				<Card style={styles.card}>
					<CardTitle>Details</CardTitle>
					<DetailRow
						icon={<SymbolView name="square.stack.3d.up" size={14} tintColor={tokens.text.hint} />}
						label="Continuity"
						value={book.canon}
					/>
					<DetailRow
						icon={<SymbolView name="book" size={14} tintColor={tokens.text.hint} />}
						label="Type"
						value={book.type}
					/>
					{book.publisher && (
						<DetailRow
							icon={<SymbolView name="building.columns" size={14} tintColor={tokens.text.hint} />}
							label="Publisher"
							value={book.publisher}
						/>
					)}
					{publishedDate && (
						<DetailRow
							icon={<SymbolView name="calendar" size={14} tintColor={tokens.text.hint} />}
							label="Published"
							value={publishedDate}
						/>
					)}
					{book.language && <DetailRow label="Language" value={book.language} />}
					{book.timeline_order != null && !showsEnrichmentTimeline && (
						<DetailRow label="Timeline" value={eraLabel(book.timeline_order)} mono />
					)}
				</Card>

				{/* Series */}
				{book.series_name && (
					<Card style={styles.card}>
						<CardTitle>Series</CardTitle>
						<DetailRow label="Name" value={book.series_name} />
						{book.series_order != null && book.series_order > 0 && (
							<DetailRow
								icon={<SymbolView name="number" size={14} tintColor={tokens.text.hint} />}
								label="Book"
								value={`#${book.series_order}`}
							/>
						)}
					</Card>
				)}

				{/* Formats */}
				{book.format && book.format.length > 0 && (
					<Card style={styles.card}>
						<CardTitle>Formats</CardTitle>
						<View style={styles.formatRow}>
							{book.format.map((f) => (
								<View key={f} style={styles.formatChip}>
									<Text style={styles.formatText}>{f}</Text>
								</View>
							))}
						</View>
					</Card>
				)}

				{/* Identifiers */}
				{isbns.length > 0 && (
					<Card style={styles.card}>
						<CardTitle>Identifiers</CardTitle>
						{isbns.map((isbn) => (
							<DetailRow key={isbn} label="ISBN" value={isbn} mono isbn />
						))}
					</Card>
				)}

				{/* Era */}
				{book.era && (
					<Card style={styles.card}>
						<CardTitle>Era</CardTitle>
						<DetailRow label="Timeline Era" value={book.era} />
					</Card>
				)}
			</ScrollView>

			{isPreview ? null : <BookDetailToolbar bookId={book.id} />}
		</>
	);
}

/**
 * Header favorite toggle as a native right-placement `Stack.Toolbar` button — the system
 * renders it as a real bar-button item (with its own glass), so we don't nest a custom glass
 * button inside the header's glass. Filled blue star when active.
 */
function FavoriteHeaderButton({ bookId }: { bookId: string }) {
	const { userBooks, toggleShelf } = useUserBooks();
	const active = userBooks.get(bookId)?.favorite ?? false;
	return (
		<Stack.Toolbar placement="right">
			<Stack.Toolbar.Button
				icon={active ? 'star.fill' : 'star'}
				tintColor={active ? tokens.accent.primary : undefined}
				accessibilityLabel={active ? 'Remove from favorites' : 'Add to favorites'}
				onPress={() => toggleShelf(bookId, 'favorite')}
			/>
		</Stack.Toolbar>
	);
}

/**
 * One VoiceOver stop per row: the icon, label and value are grouped and spoken as
 * "<label>, <value>" (#403). `isbn` spaces the digits so they read one by one.
 *
 * Label column (#405, same approach as the book row in #431): 80pt at default text, wider in
 * step with the font so no label breaks mid-word, and stacked above the value at accessibility
 * sizes, where a side column would starve the value.
 */
function DetailRow({
	icon,
	label,
	value,
	mono,
	isbn,
}: {
	icon?: React.ReactNode;
	label: string;
	value: string;
	mono?: boolean;
	isbn?: boolean;
}) {
	const { fontScale } = useWindowDimensions();
	const column = labelColumnLayout({ width: DETAIL_LABEL_WIDTH, fontScale });
	const leading = icon ?? <View style={styles.iconSpacer} />;
	return (
		<View
			style={styles.detailRow}
			accessible
			accessibilityRole="text"
			accessibilityLabel={detailRowLabel(label, value, { isbn })}
		>
			{column.stacked ? (
				<View style={styles.detailStack}>
					<View style={styles.detailLabelLine}>
						{leading}
						<Text style={[styles.detailLabel, styles.detailLabelStacked]}>{label}</Text>
					</View>
					<Text style={[styles.detailValue, styles.detailValueStacked, mono && styles.mono]}>
						{value}
					</Text>
				</View>
			) : (
				<>
					{leading}
					<Text style={[styles.detailLabel, { width: column.width }]}>{label}</Text>
					<Text style={[styles.detailValue, styles.detailValueFill, mono && styles.mono]}>
						{value}
					</Text>
				</>
			)}
		</View>
	);
}

const styles = StyleSheet.create({
	container: {
		flex: 1,
		backgroundColor: tokens.surface.background,
	},
	content: {
		padding: 20,
	},
	notFound: {
		backgroundColor: tokens.surface.background,
	},
	title: {
		fontSize: 20,
		fontWeight: '700',
		color: tokens.text.primary,
	},
	author: {
		fontSize: 16,
		marginTop: 2,
		color: tokens.text.secondary,
	},
	hero: {
		// Full-bleed past the content padding so the glow isn't boxed in.
		marginHorizontal: -20,
		height: Math.round(HERO_CARD_W * RIG_HEIGHT),
		marginTop: 4,
		marginBottom: 16,
	},
	heroFace: {
		position: 'absolute',
		left: '50%',
		marginLeft: -HERO_CARD_W / 2,
		// Card centre sits RIG_LIFT card widths above the canvas centre (the rig is lifted so card
		// + beam + emitter are centred) — keep the static face on the same spot as the 3D card.
		top: Math.round((HERO_CARD_W * RIG_HEIGHT - HERO_CARD_W * 1.5) / 2 - HERO_CARD_W * RIG_LIFT),
	},
	heroText: {
		width: HERO_CARD_W,
		height: HERO_CARD_W * 1.5,
	},
	synopsis: {
		fontSize: 14,
		lineHeight: 20,
		color: tokens.text.primary,
		marginBottom: 20,
	},
	amazon: {
		marginBottom: 20,
	},
	enrichmentError: {
		// Same gap below as the enrichment stack it stands in for.
		marginBottom: 20,
	},
	card: {
		marginBottom: 12,
	},
	detailRow: {
		flexDirection: 'row',
		alignItems: 'center',
		gap: 8,
		paddingVertical: 8,
		borderTopWidth: StyleSheet.hairlineWidth,
		borderTopColor: tokens.border.subtle,
	},
	iconSpacer: {
		width: DETAIL_ICON_SIZE,
	},
	// Width comes from labelColumnLayout at render (#405).
	detailLabel: {
		fontSize: 13,
		color: tokens.text.tertiary,
	},
	detailValue: {
		fontSize: 14,
		color: tokens.text.primary,
	},
	detailValueFill: {
		flex: 1,
	},
	// Accessibility sizes: label line (icon + label) over a full-width value.
	detailStack: {
		flex: 1,
		gap: 4,
	},
	detailLabelLine: {
		flexDirection: 'row',
		alignItems: 'center',
		gap: 8,
	},
	detailLabelStacked: {
		flexShrink: 1,
	},
	detailValueStacked: {
		// Aligns the value with the label text: icon + row gap.
		paddingLeft: DETAIL_ICON_SIZE + 8,
	},
	mono: {
		fontSize: 13,
	},
	formatRow: {
		flexDirection: 'row',
		flexWrap: 'wrap',
		gap: 6,
		paddingTop: 8,
	},
	formatChip: {
		paddingHorizontal: 10,
		paddingVertical: 5,
		borderRadius: 6,
		backgroundColor: tokens.surface.background,
		borderWidth: StyleSheet.hairlineWidth,
		borderColor: tokens.border.subtle,
	},
	formatText: {
		fontSize: 12,
		color: tokens.text.secondary,
	},
});

/**
 * The detail hero: a single-card 3D hologram stage sized to the whole rig (card + beam +
 * emitter + glow), with the static HoloFace on top until the stage's first frame — or for good
 * when 3D is unavailable (non-iOS, no WebGPU, kill-switch, failure).
 */
function DetailHero({ book }: { book: Book }) {
	const status = useHoloStatus();
	// A long-press peek (`Link.Preview` on the book rows) renders this screen in a context-menu
	// preview: keep it to the static face rather than spinning up a WebGPU device for a glance.
	const isPreview = useIsPreview();
	const [stageReady, setStageReady] = useState(false);
	const stageBooks = useMemo<StageBook[]>(
		() => [
			{
				key: book.id,
				coverUri: book.cover_image,
				fallbackColor: getCoverColor(book.title),
				skySeed: book.title,
			},
		],
		[book.id, book.cover_image, book.title],
	);
	// What the 3D card shows. None yet (the stage reports ready after a timeout even if the cover
	// is still loading) → keep HoloFace up; `sky` (no cover, or it failed) → overlay the title.
	const [face, setFace] = useState<StageFace | null>(null);
	const onFacesChange = useCallback((faces: ReadonlyMap<number, StageFace>) => {
		setFace(faces.get(0) ?? null);
	}, []);
	const show3D = !isPreview && status.kind === 'available' && stageReady && face !== null;
	return (
		<View style={styles.hero}>
			{isPreview ? null : (
				<HoloStage
					mode="single"
					books={stageBooks}
					cardWidth={HERO_CARD_W}
					pixelRatioCap={2}
					onReadyChange={setStageReady}
					onFacesChange={onFacesChange}
				/>
			)}
			{/* The card-sized slot stays mounted across HoloFace → 3D so the row cover's zoom
			    (Link.AppleZoom in BookCard) has a stable target to land on and return from. */}
			<View pointerEvents={show3D ? 'none' : 'auto'} style={styles.heroFace}>
				<Link.AppleZoomTarget>
					{/* collapsable={false}: the zoom target needs exactly one native child, and
					    without it this View can be flattened away, leaving an empty slot. */}
					<View collapsable={false} style={styles.heroText}>
						{show3D ? (
							face === 'sky' ? (
								<NoCoverText title={book.title} author={book.author} width={HERO_CARD_W} />
							) : null
						) : (
							<HoloFace
								coverUri={book.cover_image}
								title={book.title}
								author={book.author}
								width={HERO_CARD_W}
								height={HERO_CARD_W * 1.5}
							/>
						)}
					</View>
				</Link.AppleZoomTarget>
			</View>
		</View>
	);
}
