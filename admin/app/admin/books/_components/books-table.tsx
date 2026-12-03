'use client';

import { deleteBook, patchBook } from '@/app/_actions/books';
import { fillEmpty, googleBooksStatus, refetchCover } from '@/app/_actions/bulk';
import { recheckWiki } from '@/app/_actions/enrichment';
import { EnrichmentStatusBadge } from '@/components/enrichment-status-badge';
import {
	AlertDialog,
	AlertDialogCancel,
	AlertDialogContent,
	AlertDialogDescription,
	AlertDialogFooter,
	AlertDialogHeader,
	AlertDialogTitle,
	AlertDialogTrigger,
} from '@/components/ui/alert-dialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Progress } from '@/components/ui/progress';
import {
	Table,
	TableBody,
	TableCell,
	TableHead,
	TableHeader,
	TableRow,
} from '@/components/ui/table';
import { callAction } from '@/lib/call-action';
import { ISSUE_DEFS, type IssueKey } from '@/lib/issues';
import { missingAsUndefined } from '@/lib/sort-missing';
import type { DbTarget } from '@/lib/supabase-admin';
import {
	RECHECK_WOOKIEEPEDIA_LABEL,
	ariaSortFor,
	diffLinkLabel,
	editCellLabel,
	filterStatusLabel,
	focusTargetAfterRemove,
	selectRowLabel,
} from '@/lib/table-a11y';
import { thumbUrl } from '@/lib/thumb-url';
import { cn } from '@/lib/utils';
import { type BulkItemResult, runBulkSequential } from '@app/bulk-run';
import { ISBN_PROBLEM_LABEL, scannerIsbnProblems } from '@app/catalog-health';
import { createRowSaveQueue, newerUpdatedAt, queueRowSave } from '@app/serial-save';
import type { Database } from '@app/types';
import {
	ENRICHMENT_STATUSES,
	ENRICHMENT_STATUS_LABELS,
	type EnrichmentStatus,
} from '@app/wookieepedia/enrichment-status';
import {
	type CellContext,
	type Column,
	type RowData,
	type RowSelectionState,
	type SortingState,
	createColumnHelper,
	flexRender,
	getCoreRowModel,
	getFilteredRowModel,
	getSortedRowModel,
	useReactTable,
} from '@tanstack/react-table';
import {
	ArrowDown,
	ArrowUp,
	ChevronsUpDown,
	ExternalLink,
	ImageDown,
	ListChecks,
	Loader2,
	RefreshCw,
	Trash2,
	Wand2,
} from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
	startTransition,
	useEffect,
	useMemo,
	useOptimistic,
	useRef,
	useState,
	useTransition,
} from 'react';
import { toast } from 'sonner';

type BookRow = Database['public']['Tables']['books']['Row'];

export type BookListRow = Pick<
	BookRow,
	| 'id'
	| 'slug'
	| 'title'
	| 'author'
	| 'canon'
	| 'era'
	| 'type'
	| 'series_name'
	| 'series_order'
	| 'timeline_order'
	| 'primary_isbn'
	| 'isbn'
	| 'format'
	| 'publisher'
	| 'date_published'
	| 'cover_image'
	| 'updated_at'
>;

type RowWithIssues = BookListRow & {
	issues: IssueKey[];
	/** null when the enrichment status couldn't be derived (DB/table error). */
	enrichment: EnrichmentStatus | null;
	enrichmentReason: string | null;
};
export type CatalogRow = RowWithIssues;

export type EnrichmentSummary = {
	counts: Record<EnrichmentStatus, number>;
	/** Why statuses are missing (e.g. book_enrichment unreadable on this target). */
	error: string | null;
	/** Whether the live wiki health check ran (missing/redirect flags need it). */
	wikiChecked: boolean;
	/** data/enrichment-pins.json readable (false on the hosted deploy). */
	pinsAvailable: boolean;
	pinErrors: number;
};

type EditableField = 'title' | 'publisher' | 'era' | 'date_published';

/** Spoken name of each inline-edit field; the input reads "<field> of <book title>". */
const FIELD_LABELS: Record<EditableField, string> = {
	title: 'Title',
	publisher: 'Publisher',
	era: 'Era',
	date_published: 'Publication date',
};

declare module '@tanstack/react-table' {
	interface TableMeta<TData extends RowData> {
		updateField: (id: string, field: EditableField, value: string | null) => void;
		removeRow: (id: string) => void;
		focusAfterRemove: () => void;
		/** The DB target this page rendered with; every write sends it back (#483, #487). */
		dbTarget: DbTarget;
	}
}

function DeleteBookCell({
	id,
	slug,
	title,
	dbTarget,
	onDeleted,
	onFocusAfterDelete,
}: {
	id: string;
	slug: string;
	title: string;
	dbTarget: DbTarget;
	onDeleted: () => void;
	/** Moves focus once the row is gone; the trigger that Radix would refocus is detached. */
	onFocusAfterDelete: () => void;
}) {
	const router = useRouter();
	const [open, setOpen] = useState(false);
	const [typed, setTyped] = useState('');
	const [pending, startDelete] = useTransition();
	const deleted = useRef(false);

	return (
		<AlertDialog
			open={open}
			onOpenChange={(o) => {
				setOpen(o);
				if (!o) setTyped('');
			}}
		>
			<AlertDialogTrigger asChild>
				<Button
					variant="ghost"
					size="sm"
					className="h-7 text-muted-foreground hover:text-destructive-text"
					aria-label={`Delete ${title}`}
					data-row-delete={id}
				>
					<Trash2 className="size-3.5" />
				</Button>
			</AlertDialogTrigger>
			<AlertDialogContent
				// Runs after the dialog (and, on delete, its row) unmounts (#387).
				onCloseAutoFocus={(e) => {
					if (!deleted.current) return;
					deleted.current = false;
					e.preventDefault();
					onFocusAfterDelete();
				}}
			>
				<AlertDialogHeader>
					<AlertDialogTitle>Delete “{title}”?</AlertDialogTitle>
					<AlertDialogDescription>
						This permanently removes the book. Books on anyone's shelf can't be deleted; merge them
						instead. There is no undo — recovery is the CSV backup / Supabase PITR. Type{' '}
						<code className="font-mono text-foreground">{slug}</code> to confirm.
					</AlertDialogDescription>
				</AlertDialogHeader>
				<Input
					autoFocus
					aria-label={`Type ${slug} to confirm deletion`}
					value={typed}
					placeholder={slug}
					onChange={(e) => setTyped(e.target.value)}
				/>
				<AlertDialogFooter>
					<AlertDialogCancel>Cancel</AlertDialogCancel>
					<Button
						variant="destructive"
						disabled={typed.trim() !== slug || pending}
						onClick={() =>
							startDelete(async () => {
								const res = await callAction(
									() => deleteBook(id, typed.trim(), dbTarget),
									'Delete failed',
								);
								if (res.ok) {
									toast.success(`Deleted “${title}”`);
									deleted.current = true;
									setOpen(false);
									onDeleted();
								} else if (res.error.code === 'TARGET_CHANGED') {
									setOpen(false);
									toast.error(res.error.message, {
										action: { label: 'Reload', onClick: () => router.refresh() },
									});
								} else {
									toast.error(res.error.message);
								}
							})
						}
					>
						{pending && <Loader2 className="size-4 animate-spin" />} Delete
					</Button>
				</AlertDialogFooter>
			</AlertDialogContent>
		</AlertDialog>
	);
}

function EditableText({
	value,
	field,
	bookTitle,
	nullable,
	mono,
	onCommit,
}: {
	value: string | null;
	field: EditableField;
	bookTitle: string;
	nullable: boolean;
	mono?: boolean;
	onCommit: (next: string | null) => void;
}) {
	const [editing, setEditing] = useState(false);
	const [draft, setDraft] = useState(value ?? '');
	// Set only by Enter/Escape: the remounted display button takes focus back so keyboard
	// users stay on the cell. Blur (click or tab away) leaves it false and focus alone.
	const refocus = useRef(false);

	const close = (restoreFocus: boolean) => {
		refocus.current = restoreFocus;
		setEditing(false);
	};

	if (!editing) {
		return (
			<button
				ref={(el) => {
					if (el && refocus.current) {
						refocus.current = false;
						el.focus();
					}
				}}
				type="button"
				aria-label={editCellLabel(FIELD_LABELS[field], bookTitle, value)}
				className={cn(
					'w-full cursor-text rounded px-1 py-0.5 text-left hover:bg-secondary/60',
					mono && 'font-mono text-xs',
					value == null && 'text-muted-foreground',
				)}
				onClick={() => {
					setDraft(value ?? '');
					setEditing(true);
				}}
			>
				{value ?? '—'}
			</button>
		);
	}

	const commit = (restoreFocus: boolean) => {
		close(restoreFocus);
		const trimmed = draft.trim();
		const next = trimmed === '' ? (nullable ? null : value) : trimmed;
		if (next !== value) onCommit(next);
	};

	return (
		<Input
			autoFocus
			aria-label={`${FIELD_LABELS[field]} of ${bookTitle}`}
			value={draft}
			className={cn('h-7 px-1 py-0.5', mono && 'font-mono text-xs')}
			onChange={(e) => setDraft(e.target.value)}
			// Skip the blur a browser may fire as Enter/Escape unmounts the input: it would
			// clear the refocus flag (and on Escape, save the discarded draft).
			onBlur={() => {
				if (!refocus.current) commit(false);
			}}
			onKeyDown={(e) => {
				if (e.key === 'Enter') commit(true);
				if (e.key === 'Escape') close(true);
			}}
		/>
	);
}

function SortHeader({ column, label }: { column: Column<RowWithIssues, unknown>; label: string }) {
	const sorted = column.getIsSorted();
	return (
		<Button
			variant="ghost"
			size="sm"
			className="-ml-2 h-8"
			onClick={() => column.toggleSorting(sorted === 'asc')}
		>
			{label}
			{sorted === 'asc' ? (
				<ArrowUp className="ml-1 size-3.5" />
			) : sorted === 'desc' ? (
				<ArrowDown className="ml-1 size-3.5" />
			) : (
				<ChevronsUpDown className="ml-1 size-3.5 opacity-50" />
			)}
		</Button>
	);
}

const columnHelper = createColumnHelper<RowWithIssues>();

function editableCell(field: EditableField, opts: { nullable: boolean; mono?: boolean }) {
	return ({ getValue, row, table }: CellContext<RowWithIssues, string | null>) => (
		<EditableText
			value={getValue()}
			field={field}
			bookTitle={row.original.title}
			nullable={opts.nullable}
			mono={opts.mono}
			onCommit={(next) => table.options.meta?.updateField(row.original.id, field, next)}
		/>
	);
}

const columns = [
	columnHelper.display({
		id: 'select',
		header: ({ table }) => (
			<Checkbox
				aria-label="Select all"
				checked={
					table.getIsAllRowsSelected()
						? true
						: table.getIsSomeRowsSelected()
							? 'indeterminate'
							: false
				}
				onCheckedChange={(value) => table.toggleAllRowsSelected(!!value)}
			/>
		),
		cell: ({ row }) => (
			<Checkbox
				aria-label={selectRowLabel(row.original.title)}
				checked={row.getIsSelected()}
				onCheckedChange={(value) => row.toggleSelected(!!value)}
			/>
		),
		enableSorting: false,
	}),
	columnHelper.accessor('cover_image', {
		header: '',
		enableSorting: false,
		cell: ({ getValue, row }) => {
			const url = getValue();
			return url ? (
				<img
					src={thumbUrl(url) ?? undefined}
					alt=""
					className="h-12 w-8 rounded-sm border border-border object-cover"
					loading="lazy"
				/>
			) : (
				<div className="flex h-12 w-8 items-center justify-center rounded-sm border border-border bg-muted text-[10px] text-muted-foreground">
					{row.original.title.slice(0, 1)}
				</div>
			);
		},
	}),
	columnHelper.accessor('title', {
		header: ({ column }) => <SortHeader column={column} label="Title" />,
		cell: ({ getValue, row, table }) => (
			<div className="min-w-[220px]">
				<EditableText
					value={getValue()}
					field="title"
					bookTitle={row.original.title}
					nullable={false}
					onCommit={(next) => table.options.meta?.updateField(row.original.id, 'title', next)}
				/>
				<div className="px-1 text-muted-foreground text-xs">{row.original.slug}</div>
			</div>
		),
	}),
	columnHelper.accessor((r) => r.author?.join('; ') ?? '', {
		id: 'author',
		header: 'Author',
		enableSorting: false,
		cell: ({ getValue }) => <span className="text-sm">{getValue()}</span>,
	}),
	columnHelper.accessor('canon', {
		header: ({ column }) => <SortHeader column={column} label="Canon" />,
		cell: ({ getValue }) => {
			const isCanon = getValue() === 'Canon';
			return (
				<Badge
					variant="outline"
					className={cn(
						'border-transparent',
						isCanon ? 'bg-canon text-canon-foreground' : 'bg-legends text-legends-foreground',
					)}
				>
					{getValue()}
				</Badge>
			);
		},
	}),
	columnHelper.accessor('type', {
		header: ({ column }) => <SortHeader column={column} label="Type" />,
		cell: ({ getValue }) => <span className="text-sm">{getValue()}</span>,
	}),
	columnHelper.accessor(
		(r) =>
			r.series_name ? `${r.series_name}${r.series_order != null ? ` #${r.series_order}` : ''}` : '',
		{
			id: 'series',
			header: 'Series',
			enableSorting: false,
			cell: ({ getValue }) => <span className="text-muted-foreground text-sm">{getValue()}</span>,
		},
	),
	// null -> undefined so sortUndefined: 'last' applies (#457).
	columnHelper.accessor((r) => missingAsUndefined(r.timeline_order), {
		id: 'timeline_order',
		header: ({ column }) => <SortHeader column={column} label="Timeline" />,
		sortUndefined: 'last',
		cell: ({ getValue }) => {
			const v = getValue();
			return (
				<span className="text-sm tabular-nums">
					{v ?? <span className="text-muted-foreground">—</span>}
				</span>
			);
		},
	}),
	columnHelper.accessor('primary_isbn', {
		header: 'Primary ISBN',
		enableSorting: false,
		cell: ({ getValue }) => (
			<span className="font-mono text-xs">
				{getValue() ?? <span className="text-muted-foreground">—</span>}
			</span>
		),
	}),
	columnHelper.accessor('isbn', {
		header: 'ISBNs',
		enableSorting: false,
		cell: ({ getValue, row }) => {
			const list = getValue() ?? [];
			if (list.length === 0) return <span className="text-muted-foreground text-xs">—</span>;
			return (
				<div className="flex max-w-[220px] flex-wrap gap-1">
					{list.map((isbn) => (
						<Badge
							key={isbn}
							variant="outline"
							className={cn(
								'font-mono text-[10px]',
								isbn === row.original.primary_isbn && 'border-saber-blue text-saber-blue',
							)}
						>
							{isbn}
						</Badge>
					))}
				</div>
			);
		},
	}),
	columnHelper.accessor('publisher', {
		header: ({ column }) => <SortHeader column={column} label="Publisher" />,
		cell: editableCell('publisher', { nullable: true }),
	}),
	columnHelper.accessor('date_published', {
		header: ({ column }) => <SortHeader column={column} label="Published" />,
		cell: editableCell('date_published', { nullable: true, mono: true }),
	}),
	columnHelper.accessor('era', {
		header: 'Era',
		enableSorting: false,
		cell: editableCell('era', { nullable: true }),
	}),
	columnHelper.accessor((r) => missingAsUndefined(r.enrichment), {
		id: 'enrichment',
		header: ({ column }) => <SortHeader column={column} label="Wiki" />,
		sortUndefined: 'last',
		cell: ({ getValue, row }) => {
			const status = getValue();
			return status ? (
				<Link href={`/admin/books/${row.original.slug}#enrichment`} className="rounded-full">
					<EnrichmentStatusBadge status={status} reason={row.original.enrichmentReason} />
				</Link>
			) : (
				<span className="text-muted-foreground text-xs">—</span>
			);
		},
	}),
	columnHelper.display({
		id: 'actions',
		header: '',
		cell: ({ row, table }) => (
			<div className="flex items-center justify-end gap-1">
				<Button asChild variant="ghost" size="sm" className="h-7 gap-1 text-saber-blue">
					<Link
						href={`/admin/books/${row.original.slug}`}
						aria-label={diffLinkLabel(row.original.title)}
					>
						Diff <ExternalLink className="size-3.5" />
					</Link>
				</Button>
				<DeleteBookCell
					id={row.original.id}
					slug={row.original.slug}
					title={row.original.title}
					dbTarget={table.options.meta!.dbTarget}
					onDeleted={() => table.options.meta?.removeRow(row.original.id)}
					onFocusAfterDelete={() => table.options.meta?.focusAfterRemove()}
				/>
			</div>
		),
	}),
];

export function BooksTable({
	rows,
	counts,
	enrichment,
	dbTarget,
}: {
	rows: RowWithIssues[];
	counts: Record<IssueKey, number>;
	enrichment: EnrichmentSummary;
	dbTarget: DbTarget;
}) {
	const router = useRouter();
	const [data, setData] = useState<RowWithIssues[]>(rows);
	// Resync local rows when the server sends fresh ones (router.refresh after a
	// bulk op or a conflict). Without this the table keeps stale `updated_at`s
	// and every later inline edit is rejected as a stale write.
	const [prevRows, setPrevRows] = useState(rows);
	if (rows !== prevRows) {
		setPrevRows(rows);
		setData(rows);
	}
	const [optimisticData, applyOptimistic] = useOptimistic(
		data,
		(state, update: { id: string; field: EditableField; value: string | null }) =>
			state.map((r) => (r.id === update.id ? { ...r, [update.field]: update.value } : r)),
	);
	const [sorting, setSorting] = useState<SortingState>([]);
	const [globalFilter, setGlobalFilter] = useState('');
	const [rowSelection, setRowSelection] = useState<RowSelectionState>({});
	const [activeIssue, setActiveIssue] = useState<IssueKey | null>(null);
	const [activeEnrichment, setActiveEnrichment] = useState<EnrichmentStatus | null>(null);
	const [rechecking, startRecheck] = useTransition();
	const [bulk, setBulk] = useState<{ label: string; done: number; total: number } | null>(null);

	const visibleData = useMemo(
		() =>
			activeIssue || activeEnrichment
				? optimisticData.filter(
						(r) =>
							(!activeIssue || r.issues.includes(activeIssue)) &&
							(!activeEnrichment || r.enrichment === activeEnrichment),
					)
				: optimisticData,
		[optimisticData, activeIssue, activeEnrichment],
	);
	const activeLabel = [
		activeIssue ? ISSUE_DEFS.find((d) => d.key === activeIssue)?.label : null,
		activeEnrichment ? `Wiki · ${ENRICHMENT_STATUS_LABELS[activeEnrichment]}` : null,
	]
		.filter(Boolean)
		.join(' + ');

	function recheck() {
		startRecheck(async () => {
			const res = await callAction(() => recheckWiki(), 'Recheck failed');
			if (!res.ok) {
				toast.error(res.error.message);
				return;
			}
			router.refresh();
			toast.success('Wiki status re-checked');
		});
	}

	// Two quick edits on one row would otherwise both send the loaded
	// `updated_at`; the queue sends the second with the first's result (#184).
	const [saveQueue] = useState(createRowSaveQueue);
	// `data` lags a save until setData commits, and by then the queue entry is
	// gone. This bridges that gap, and each commit makes it redundant (#201).
	const confirmedAt = useRef(new Map<string, string | null>());
	// biome-ignore lint/correctness/useExhaustiveDependencies: clears on each `data` commit
	useEffect(() => {
		confirmedAt.current.clear();
	}, [data]);

	const updateField = (id: string, field: EditableField, value: string | null) => {
		const loadedAt = newerUpdatedAt(
			data.find((r) => r.id === id)?.updated_at ?? null,
			confirmedAt.current.get(id) ?? null,
		);
		startTransition(async () => {
			applyOptimistic({ id, field, value });
			const res = await callAction(() =>
				queueRowSave(
					saveQueue,
					id,
					loadedAt,
					(at) => patchBook(id, at, { [field]: value }, dbTarget),
					(r) => (r.ok ? r.data.updated_at : undefined),
				),
			);
			if (res.ok) {
				const { updated_at } = res.data;
				confirmedAt.current.set(id, updated_at);
				setData((prev) =>
					prev.map((r) => (r.id === id ? { ...r, [field]: value, updated_at } : r)),
				);
				toast.success(`Saved ${field}`);
			} else if (res.error.code === 'CONFLICT' || res.error.code === 'TARGET_CHANGED') {
				toast.error(res.error.message, {
					action: { label: 'Reload', onClick: () => router.refresh() },
				});
			} else {
				toast.error(`Update failed: ${res.error.message}`);
			}
		});
	};

	const filterRef = useRef<HTMLInputElement>(null);
	const tableWrapRef = useRef<HTMLDivElement>(null);
	// Row id to focus once a deleted row unmounts; picked from the visible (sorted,
	// filtered) order while the row is still in it (#387).
	const focusAfterRemoveId = useRef<string | null>(null);

	const removeRow = (id: string) => {
		focusAfterRemoveId.current = focusTargetAfterRemove(
			table.getRowModel().rows.map((r) => r.id),
			id,
		);
		setData((prev) => prev.filter((r) => r.id !== id));
	};

	// Read after the row unmounts, so the lookup only finds controls still on the page.
	const focusAfterRemove = () => {
		const targetId = focusAfterRemoveId.current;
		focusAfterRemoveId.current = null;
		const target = targetId
			? tableWrapRef.current?.querySelector<HTMLElement>(
					`[data-row-delete="${CSS.escape(targetId)}"]`,
				)
			: null;
		(target ?? filterRef.current)?.focus();
	};

	const table = useReactTable({
		data: visibleData,
		columns,
		state: { sorting, globalFilter, rowSelection },
		getRowId: (row) => row.id,
		meta: { updateField, removeRow, focusAfterRemove, dbTarget },
		onSortingChange: setSorting,
		onGlobalFilterChange: setGlobalFilter,
		onRowSelectionChange: setRowSelection,
		enableRowSelection: true,
		// No pagination here. Left on, a pending optimistic edit hands the table
		// a new `data` array every render, each one queues a page-index reset,
		// and that render loop starves the transition that reverts the edit and
		// clears every `useTransition` pending flag (Delete stuck spinning, #210).
		autoResetPageIndex: false,
		getCoreRowModel: getCoreRowModel(),
		getSortedRowModel: getSortedRowModel(),
		getFilteredRowModel: getFilteredRowModel(),
	});

	const selectedRows = table.getSelectedRowModel().rows.map((r) => r.original);
	const selectedCount = selectedRows.length;
	const running = bulk !== null;

	function runSequential<T extends { slug: string }>(
		label: string,
		items: T[],
		fn: (item: T) => Promise<BulkItemResult>,
		opts: { usesGoogleBooks?: boolean } = {},
	) {
		return runBulkSequential({
			items,
			fn,
			probe: opts.usesGoogleBooks
				? async () => {
						const gb = await googleBooksStatus();
						if (!gb.available) {
							toast.warning(
								gb.keyed
									? 'Google Books unavailable (check GOOGLE_BOOKS_API_KEY / quota). Using Open Library only.'
									: 'Google Books is quota-blocked (keyless). Set GOOGLE_BOOKS_API_KEY in admin/.env.local to include it — using Open Library only.',
							);
						}
					}
				: undefined,
			onProbeError: (error) => {
				console.error(`${label}: Google Books status check failed`, error);
				toast.warning('Google Books status check failed. Continuing.');
			},
			onItemError: (item, error) => console.error(`${label}: ${item.slug} threw`, error),
			onProgress: (done, total) => setBulk({ label, done, total }),
			onSettled: ({ updated, failures, total, stopped }) => {
				setBulk(null);
				// Later rows were not tried; refreshing would load the other target's
				// rows under this tab, so leave that to the Reload action (#487).
				if (stopped) {
					toast.error(stopped.message, {
						action: { label: 'Reload', onClick: () => router.refresh() },
					});
					return;
				}
				if (failures.length)
					toast.error(`${label}: ${failures.length} failed (${failures.slice(0, 3).join(', ')}…)`);
				// Only claim success if something didn't fail outright.
				if (failures.length < total) toast.success(`${label}: ${updated} updated / ${total}`);
				startTransition(() => router.refresh());
			},
		});
	}

	function validateIsbns() {
		// Same predicate as catalog:health: only a bare, valid ISBN-13 scans (#477).
		const bad = selectedRows.flatMap((r) => {
			const problems = scannerIsbnProblems(r);
			if (problems.length === 0) return [];
			const reasons = [...new Set(problems.map((p) => ISBN_PROBLEM_LABEL[p.verdict]))];
			return [`${r.slug} (${reasons.join(', ')})`];
		});
		if (bad.length === 0) {
			toast.success(`All ISBNs valid across ${selectedCount} selected`);
		} else {
			const more = bad.length > 5 ? `, +${bad.length - 5} more` : '';
			toast.error(
				`${bad.length} row(s) with unscannable ISBNs: ${bad.slice(0, 5).join(', ')}${more}`,
			);
		}
	}

	return (
		<div className="flex gap-6">
			<aside className="w-52 shrink-0 space-y-1">
				<button
					type="button"
					onClick={() => {
						setActiveIssue(null);
						setActiveEnrichment(null);
					}}
					aria-pressed={activeIssue === null && activeEnrichment === null}
					className={cn(
						'flex w-full items-center justify-between rounded-md px-3 py-1.5 text-sm hover:bg-secondary/60',
						activeIssue === null && activeEnrichment === null && 'bg-secondary font-medium',
					)}
				>
					All books
					<span className="text-muted-foreground tabular-nums">{data.length}</span>
				</button>
				<div className="px-3 pt-3 pb-1 font-medium text-muted-foreground text-xs uppercase tracking-wide">
					Issues
				</div>
				{ISSUE_DEFS.map((def) => (
					<button
						key={def.key}
						type="button"
						onClick={() => setActiveIssue((cur) => (cur === def.key ? null : def.key))}
						aria-pressed={activeIssue === def.key}
						className={cn(
							'flex w-full items-center justify-between rounded-md px-3 py-1.5 text-sm hover:bg-secondary/60',
							activeIssue === def.key && 'bg-secondary font-medium',
						)}
					>
						{def.label}
						<Badge variant="outline" className="ml-2 tabular-nums">
							{counts[def.key] ?? 0}
						</Badge>
					</button>
				))}

				<div className="flex items-center justify-between px-3 pt-4 pb-1">
					<span className="font-medium text-muted-foreground text-xs uppercase tracking-wide">
						Wookieepedia
					</span>
					<Button
						variant="ghost"
						size="sm"
						className="-mr-2 h-6 px-2 text-muted-foreground text-xs"
						onClick={recheck}
						disabled={rechecking}
						aria-label={RECHECK_WOOKIEEPEDIA_LABEL}
						title="Re-check every mapped page (cached 6 h)"
					>
						<RefreshCw className={cn('size-3', rechecking && 'animate-spin')} />
						Recheck
					</Button>
				</div>
				{enrichment.error ? (
					<p className="px-3 text-destructive-text text-xs">{enrichment.error}</p>
				) : (
					ENRICHMENT_STATUSES.map((status) => (
						<button
							key={status}
							type="button"
							onClick={() => setActiveEnrichment((cur) => (cur === status ? null : status))}
							aria-pressed={activeEnrichment === status}
							className={cn(
								'flex w-full items-center justify-between rounded-md px-3 py-1.5 text-sm hover:bg-secondary/60',
								activeEnrichment === status && 'bg-secondary font-medium',
							)}
						>
							{ENRICHMENT_STATUS_LABELS[status]}
							<Badge variant="outline" className="ml-2 tabular-nums">
								{enrichment.counts[status]}
							</Badge>
						</button>
					))
				)}
				{!enrichment.error &&
					(!enrichment.wikiChecked || !enrichment.pinsAvailable || enrichment.pinErrors > 0) && (
						<ul className="space-y-1 px-3 pt-1 text-muted-foreground text-xs">
							{!enrichment.wikiChecked && (
								<li>Wiki unreachable: missing/redirect pages not checked.</li>
							)}
							{!enrichment.pinsAvailable && <li>Pin file not on this deploy: pins not shown.</li>}
							{enrichment.pinErrors > 0 && (
								<li className="text-destructive-text">
									data/enrichment-pins.json has {enrichment.pinErrors} invalid pin(s).
								</li>
							)}
						</ul>
					)}
			</aside>

			<div className="min-w-0 flex-1 space-y-3">
				<div className="flex flex-wrap items-center gap-3">
					<Input
						type="search"
						aria-label="Filter catalog"
						ref={filterRef}
						placeholder="Filter by title, author, series, publisher…"
						value={globalFilter}
						onChange={(e) => setGlobalFilter(e.target.value)}
						className="max-w-sm"
					/>
					{/* <output> is role="status": announces each new count, zero included (#356). */}
					<output aria-live="polite" className="text-muted-foreground text-sm tabular-nums">
						<span aria-hidden="true">
							{table.getFilteredRowModel().rows.length}
							{activeLabel ? ` · ${activeLabel}` : ` of ${data.length}`}
						</span>
						<span className="sr-only">
							{filterStatusLabel(table.getFilteredRowModel().rows.length, data.length, activeLabel)}
						</span>
					</output>
				</div>

				{selectedCount > 0 && (
					<div className="flex flex-wrap items-center gap-2 rounded-lg border border-border bg-card p-2">
						<span className="px-1 text-saber-blue text-sm tabular-nums">
							{selectedCount} selected
						</span>
						<Button
							variant="secondary"
							size="sm"
							disabled={running}
							onClick={() =>
								runSequential(
									'Re-fetch covers',
									selectedRows,
									(r) => refetchCover(r.slug, dbTarget),
									{
										usesGoogleBooks: true,
									},
								)
							}
						>
							<ImageDown className="size-4" /> Re-fetch covers
						</Button>
						<Button variant="secondary" size="sm" disabled={running} onClick={validateIsbns}>
							<ListChecks className="size-4" /> Validate ISBNs
						</Button>
						<Button
							variant="secondary"
							size="sm"
							disabled={running}
							onClick={() =>
								runSequential('Fill empty', selectedRows, (r) => fillEmpty(r.slug, dbTarget), {
									usesGoogleBooks: true,
								})
							}
						>
							<Wand2 className="size-4" /> Fill empty
						</Button>
						<Button
							variant="ghost"
							size="sm"
							disabled={running}
							onClick={() => setRowSelection({})}
						>
							Clear
						</Button>
						{bulk && (
							<div className="ml-auto flex items-center gap-2">
								<Progress
									aria-label={bulk.label}
									value={(bulk.done / Math.max(bulk.total, 1)) * 100}
									className="w-32"
								/>
								<span className="text-muted-foreground text-xs tabular-nums">
									{bulk.label} {bulk.done}/{bulk.total}
								</span>
							</div>
						)}
					</div>
				)}

				<div ref={tableWrapRef} className="overflow-hidden rounded-lg border border-border">
					<Table>
						<TableHeader>
							{table.getHeaderGroups().map((headerGroup) => (
								<TableRow key={headerGroup.id} className="hover:bg-transparent">
									{headerGroup.headers.map((header) => (
										<TableHead
											key={header.id}
											className="whitespace-nowrap"
											aria-sort={
												header.column.getCanSort()
													? ariaSortFor(header.column.getIsSorted())
													: undefined
											}
										>
											{header.isPlaceholder
												? null
												: flexRender(header.column.columnDef.header, header.getContext())}
										</TableHead>
									))}
								</TableRow>
							))}
						</TableHeader>
						<TableBody>
							{table.getRowModel().rows.length === 0 ? (
								<TableRow>
									<TableCell
										colSpan={columns.length}
										className="h-24 text-center text-muted-foreground"
									>
										No transmissions received — adjust the filter or search.
									</TableCell>
								</TableRow>
							) : (
								table.getRowModel().rows.map((row) => (
									<TableRow key={row.id} data-state={row.getIsSelected() && 'selected'}>
										{row.getVisibleCells().map((cell) => (
											<TableCell key={cell.id} className="py-1.5 align-top">
												{flexRender(cell.column.columnDef.cell, cell.getContext())}
											</TableCell>
										))}
									</TableRow>
								))
							)}
						</TableBody>
					</Table>
				</div>
			</div>
		</div>
	);
}
