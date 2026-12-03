'use client';

import { createBook } from '@/app/_actions/books';
import { type NewBookSearch, searchForNewBook } from '@/app/_actions/lookup';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from '@/components/ui/select';
import { callAction } from '@/lib/call-action';
import { firstInvalidField } from '@/lib/form-a11y';
import { runResettingSearch } from '@/lib/resetting-search';
import { candidateIsEmpty, prefillLabel, searchStatusLabel } from '@/lib/search-a11y';
import type { DbTarget } from '@/lib/supabase-admin';
import {
	NEW_BOOK_FIELD_ORDER,
	type NewBookErrors,
	type NewBookField,
	createSchema,
	newBookErrors,
	numOrNull,
} from '@app/book-schema';
import { slugify } from '@app/slug';
import type { BookCandidate, LookupResult } from '@app/sources/types';
import { Loader2, Sparkles } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { type ReactNode, useId, useMemo, useRef, useState, useTransition } from 'react';
import { flushSync } from 'react-dom';
import { toast } from 'sonner';

const CANON = ['Canon', 'Legends'] as const;
const TYPE = ['Adult Novel', 'YA Novel', 'Middle Grade Novel'] as const;

type FormState = {
	title: string;
	slug: string;
	slugTouched: boolean;
	author: string; // comma-separated
	canon: (typeof CANON)[number];
	type: (typeof TYPE)[number];
	era: string;
	series_name: string;
	series_order: string;
	timeline_order: string;
	publisher: string;
	date_published: string;
	language: string;
	isbn: string; // semicolon-separated
	primary_isbn: string;
	format: string; // semicolon-separated
	cover_image: string;
	synopsis: string;
};

const EMPTY: FormState = {
	title: '',
	slug: '',
	slugTouched: false,
	author: '',
	canon: 'Canon',
	type: 'Adult Novel',
	era: '',
	series_name: '',
	series_order: '',
	timeline_order: '',
	publisher: '',
	date_published: '',
	language: '',
	isbn: '',
	primary_isbn: '',
	format: '',
	cover_image: '',
	synopsis: '',
};

function splitList(value: string): string[] {
	return value
		.split(/[;,]/)
		.map((s) => s.trim())
		.filter(Boolean);
}

function orNull(value: string): string | null {
	const t = value.trim();
	return t.length > 0 ? t : null;
}

export function NewBookForm({ dbTarget }: { dbTarget: DbTarget }) {
	const router = useRouter();
	const [form, setForm] = useState<FormState>(EMPTY);
	const [errors, setErrors] = useState<NewBookErrors>({});
	const formRef = useRef<HTMLElement>(null);
	const [results, setResults] = useState<LookupResult | null>(null);
	const [searching, startSearch] = useTransition();
	const [saving, startSave] = useTransition();

	function set<K extends keyof FormState>(key: K, value: FormState[K]) {
		setForm((f) => ({ ...f, [key]: value }));
		const fields: string[] = [key];
		// An untouched slug follows the title; Primary ISBN is checked against the ISBNs.
		if (key === 'title' && !form.slugTouched) fields.push('slug');
		if (key === 'isbn') fields.push('primary_isbn');
		clearErrors(fields);
	}

	function clearErrors(fields: readonly string[]) {
		setErrors((e) =>
			fields.some((f) => e[f])
				? { ...e, ...Object.fromEntries(fields.map((f) => [f, undefined])) }
				: e,
		);
	}

	function showErrors(fieldErrors: NewBookErrors) {
		// Commit aria-invalid/aria-describedby first so focus reads the error.
		flushSync(() => setErrors(fieldErrors));
		const first = firstInvalidField(fieldErrors, NEW_BOOK_FIELD_ORDER);
		if (first) formRef.current?.querySelector<HTMLElement>(`[data-field="${first}"]`)?.focus();
	}

	const control = (field: NewBookField, id: string) => ({
		'data-field': field,
		'aria-invalid': errors[field] ? true : undefined,
		'aria-describedby': errors[field] ? `${id}-error` : undefined,
	});

	const effectiveSlug = useMemo(
		() => (form.slugTouched ? form.slug : slugify(form.title)),
		[form.slug, form.slugTouched, form.title],
	);

	function runSearch() {
		const query: NewBookSearch = {
			isbn: form.isbn.split(/[;,]/)[0]?.trim() || undefined,
			title: form.title.trim() || undefined,
			author: form.author.split(',')[0]?.trim() || undefined,
		};
		// Clears results first so a repeat search re-announces and a failed one leaves no stale cards.
		runResettingSearch(
			setResults,
			startSearch,
			() => callAction(() => searchForNewBook(query), 'Search failed'),
			(error) => toast.error(error.message),
		);
	}

	function prefill(c: BookCandidate, label: string) {
		setForm((f) => ({
			...f,
			isbn: c.isbn?.length ? c.isbn.join(';') : f.isbn,
			primary_isbn: c.isbn?.[0] ?? f.primary_isbn,
			cover_image: c.cover_image ?? f.cover_image,
			publisher: c.publisher ?? f.publisher,
			date_published: c.date_published ?? f.date_published,
			language: c.language ?? f.language,
			synopsis: c.synopsis ?? f.synopsis,
			format: c.format?.length ? c.format.join(';') : f.format,
		}));
		clearErrors([
			...(c.isbn?.length ? ['isbn', 'primary_isbn'] : []),
			...(c.cover_image ? ['cover_image'] : []),
			...(c.date_published ? ['date_published'] : []),
		]);
		toast.success(`Prefilled from ${label}`);
	}

	function save() {
		const input = {
			title: form.title.trim(),
			slug: effectiveSlug,
			author: splitList(form.author),
			canon: form.canon,
			type: form.type,
			era: orNull(form.era),
			series_name: orNull(form.series_name),
			series_order: numOrNull(form.series_order),
			timeline_order: numOrNull(form.timeline_order),
			publisher: orNull(form.publisher),
			date_published: orNull(form.date_published),
			language: orNull(form.language),
			isbn: splitList(form.isbn),
			primary_isbn: orNull(form.primary_isbn),
			format: splitList(form.format),
			cover_image: orNull(form.cover_image),
			synopsis: orNull(form.synopsis),
		};
		const parsed = createSchema.safeParse(input);
		if (!parsed.success) {
			showErrors(newBookErrors(parsed.error, input));
			return;
		}
		setErrors({});
		startSave(async () => {
			const res = await callAction(() => createBook({ ...input }, dbTarget), 'Create failed');
			if (!res.ok) {
				if (res.error.code === 'TARGET_CHANGED') {
					toast.error(res.error.message, {
						action: { label: 'Reload', onClick: () => router.refresh() },
					});
					return;
				}
				if (res.error.code === 'SLUG_TAKEN') {
					const suggested = res.error.message.match(/try "([^"]+)"/)?.[1];
					if (suggested) setForm((f) => ({ ...f, slug: suggested, slugTouched: true }));
					showErrors({ slug: res.error.message });
					return;
				}
				toast.error(res.error.message);
				return;
			}
			toast.success(`Created "${res.data.title}"`);
			router.push(`/admin/books/${res.data.slug}`);
		});
	}

	return (
		<div className="space-y-8">
			{/* Search */}
			<section className="rounded-lg border border-border bg-card p-4">
				<h2 className="mb-3 font-medium text-sm">Search Open Library + Google Books</h2>
				<div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
					<Field label="ISBN">
						{(id) => (
							<Input
								id={id}
								value={form.isbn}
								onChange={(e) => set('isbn', e.target.value)}
								placeholder="978…"
							/>
						)}
					</Field>
					<Field label="Title">
						{(id) => (
							<Input id={id} value={form.title} onChange={(e) => set('title', e.target.value)} />
						)}
					</Field>
					<Field label="Author">
						{(id) => (
							<Input id={id} value={form.author} onChange={(e) => set('author', e.target.value)} />
						)}
					</Field>
				</div>
				<Button className="mt-3" onClick={runSearch} disabled={searching}>
					{searching ? (
						<Loader2 className="size-4 animate-spin" />
					) : (
						<Sparkles className="size-4" />
					)}
					Search
				</Button>
				{/* <output> is role="status"; always mounted so the first result set is announced (#356). */}
				<output aria-live="polite" className="sr-only">
					{searchStatusLabel(results)}
				</output>

				{results && (
					<div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
						<Candidate
							label="Open Library"
							candidate={results.ol}
							onUse={() => prefill(results.ol, 'Open Library')}
						/>
						<Candidate
							label="Google Books"
							candidate={results.gb}
							onUse={() => prefill(results.gb, 'Google Books')}
						/>
					</div>
				)}
			</section>

			{/* Form */}
			<section ref={formRef} className="grid grid-cols-1 gap-4 sm:grid-cols-2">
				<Field label="Title *" error={errors.title}>
					{(id) => (
						<Input
							id={id}
							{...control('title', id)}
							aria-required
							value={form.title}
							onChange={(e) => set('title', e.target.value)}
						/>
					)}
				</Field>
				<Field label="Slug * (editable now, immutable after create)" error={errors.slug}>
					{(id) => (
						<Input
							id={id}
							{...control('slug', id)}
							aria-required
							value={effectiveSlug}
							onChange={(e) => {
								setForm((f) => ({ ...f, slug: e.target.value, slugTouched: true }));
								clearErrors(['slug']);
							}}
						/>
					)}
				</Field>
				<Field label="Author (comma-separated)" error={errors.author}>
					{(id) => (
						<Input
							id={id}
							{...control('author', id)}
							value={form.author}
							onChange={(e) => set('author', e.target.value)}
						/>
					)}
				</Field>
				<div className="grid grid-cols-2 gap-3">
					<Field label="Canon">
						{(id) => (
							<EnumSelect
								id={id}
								value={form.canon}
								options={CANON}
								onChange={(v) => set('canon', v)}
							/>
						)}
					</Field>
					<Field label="Type">
						{(id) => (
							<EnumSelect
								id={id}
								value={form.type}
								options={TYPE}
								onChange={(v) => set('type', v)}
							/>
						)}
					</Field>
				</div>
				<Field label="Series name" error={errors.series_name}>
					{(id) => (
						<Input
							id={id}
							{...control('series_name', id)}
							value={form.series_name}
							onChange={(e) => set('series_name', e.target.value)}
						/>
					)}
				</Field>
				<div className="grid grid-cols-3 gap-3">
					<Field label="Series #" error={errors.series_order}>
						{(id) => (
							<Input
								id={id}
								{...control('series_order', id)}
								value={form.series_order}
								onChange={(e) => set('series_order', e.target.value)}
							/>
						)}
					</Field>
					<Field label="Timeline" error={errors.timeline_order}>
						{(id) => (
							<Input
								id={id}
								{...control('timeline_order', id)}
								value={form.timeline_order}
								onChange={(e) => set('timeline_order', e.target.value)}
							/>
						)}
					</Field>
					<Field label="Era" error={errors.era}>
						{(id) => (
							<Input
								id={id}
								{...control('era', id)}
								value={form.era}
								onChange={(e) => set('era', e.target.value)}
							/>
						)}
					</Field>
				</div>
				<Field label="Publisher" error={errors.publisher}>
					{(id) => (
						<Input
							id={id}
							{...control('publisher', id)}
							value={form.publisher}
							onChange={(e) => set('publisher', e.target.value)}
						/>
					)}
				</Field>
				<div className="grid grid-cols-2 gap-3">
					<Field label="Published (YYYY-MM-DD)" error={errors.date_published}>
						{(id) => (
							<Input
								id={id}
								{...control('date_published', id)}
								value={form.date_published}
								onChange={(e) => set('date_published', e.target.value)}
							/>
						)}
					</Field>
					<Field label="Language" error={errors.language}>
						{(id) => (
							<Input
								id={id}
								{...control('language', id)}
								value={form.language}
								onChange={(e) => set('language', e.target.value)}
							/>
						)}
					</Field>
				</div>
				<Field label="ISBNs (semicolon-separated)" error={errors.isbn}>
					{(id) => (
						<Input
							id={id}
							{...control('isbn', id)}
							value={form.isbn}
							onChange={(e) => set('isbn', e.target.value)}
						/>
					)}
				</Field>
				<Field label="Primary ISBN (must be one of the ISBNs)" error={errors.primary_isbn}>
					{(id) => (
						<Input
							id={id}
							{...control('primary_isbn', id)}
							value={form.primary_isbn}
							onChange={(e) => set('primary_isbn', e.target.value)}
						/>
					)}
				</Field>
				<Field label="Formats (semicolon-separated)" error={errors.format}>
					{(id) => (
						<Input
							id={id}
							{...control('format', id)}
							value={form.format}
							onChange={(e) => set('format', e.target.value)}
						/>
					)}
				</Field>
				<Field label="Cover image URL" error={errors.cover_image}>
					{(id) => (
						<Input
							id={id}
							{...control('cover_image', id)}
							value={form.cover_image}
							onChange={(e) => set('cover_image', e.target.value)}
						/>
					)}
				</Field>
				<div className="sm:col-span-2">
					<Field label="Synopsis" error={errors.synopsis}>
						{(id) => (
							<textarea
								id={id}
								{...control('synopsis', id)}
								className="min-h-24 w-full rounded-md border border-input bg-transparent px-3 py-2 text-sm aria-invalid:border-destructive"
								value={form.synopsis}
								onChange={(e) => set('synopsis', e.target.value)}
							/>
						)}
					</Field>
				</div>
			</section>

			<div className="flex items-center gap-3">
				<Button onClick={save} disabled={saving}>
					{saving && <Loader2 className="size-4 animate-spin" />}
					Create book
				</Button>
				<Button variant="ghost" onClick={() => router.push('/admin/books')} disabled={saving}>
					Cancel
				</Button>
			</div>
		</div>
	);
}

// Children is a render prop so the label and its control share one useId() id.
function Field({
	label,
	error,
	children,
}: {
	label: string;
	error?: string;
	children: (id: string) => ReactNode;
}) {
	const id = useId();
	return (
		<div className="space-y-1.5">
			<Label htmlFor={id} className="text-muted-foreground text-xs">
				{label}
			</Label>
			{children(id)}
			{error && (
				<p id={`${id}-error`} className="text-destructive-text text-xs">
					{error}
				</p>
			)}
		</div>
	);
}

function EnumSelect<T extends string>({
	id,
	value,
	options,
	onChange,
}: {
	id: string;
	value: T;
	options: readonly T[];
	onChange: (value: T) => void;
}) {
	return (
		<Select value={value} onValueChange={(v) => onChange(v as T)}>
			<SelectTrigger id={id}>
				<SelectValue />
			</SelectTrigger>
			<SelectContent>
				{options.map((o) => (
					<SelectItem key={o} value={o}>
						{o}
					</SelectItem>
				))}
			</SelectContent>
		</Select>
	);
}

function Candidate({
	label,
	candidate,
	onUse,
}: {
	label: string;
	candidate: BookCandidate;
	onUse: () => void;
}) {
	const empty = candidateIsEmpty(candidate);
	return (
		<div className="rounded-md border border-border p-3 text-sm">
			<div className="mb-2 flex items-center justify-between">
				<span className="font-medium">{label}</span>
				<Button
					size="sm"
					variant="outline"
					onClick={onUse}
					disabled={empty}
					aria-label={prefillLabel(label)}
				>
					Prefill
				</Button>
			</div>
			{empty ? (
				<p className="text-muted-foreground text-xs">No match</p>
			) : (
				// Inline dt/dd keep the one-line "Term: value" rows (#356).
				<dl className="space-y-1 text-muted-foreground text-xs">
					<div>
						<dt className="inline">ISBNs:</dt>{' '}
						<dd className="inline">{candidate.isbn?.join(', ') || '—'}</dd>
					</div>
					<div>
						<dt className="inline">Publisher:</dt>{' '}
						<dd className="inline">{candidate.publisher || '—'}</dd>
					</div>
					<div>
						<dt className="inline">Published:</dt>{' '}
						<dd className="inline">{candidate.date_published || '—'}</dd>
					</div>
					<div>
						<dt className="inline">Language:</dt>{' '}
						<dd className="inline">{candidate.language || '—'}</dd>
					</div>
				</dl>
			)}
		</div>
	);
}
