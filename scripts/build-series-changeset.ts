/**
 * Build data/discovery/catalog-series.json (#501) from the live-catalog mirror
 * data/catalog-backup.csv. Offline and read-only: no Supabase, no network.
 *
 *   npx tsx scripts/build-series-changeset.ts            # write the changeset
 *   npx tsx scripts/build-series-changeset.ts --dry-run  # print the summary only
 *
 * Rules live in lib/wookieepedia/series-changeset.ts (SERIES_POLICY). Review
 * with a dry-run against a LOCAL DB restored from the same backup, then the
 * admin /diff:
 *
 *   npx tsx scripts/apply-catalog-changeset.ts --changeset data/discovery/catalog-series.json
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseBackup } from '../lib/csv/backup';
import { type SeriesRow, buildSeriesChangeset } from '../lib/wookieepedia/series-changeset';

const ROOT = resolve(__dirname, '..');
const BACKUP = resolve(ROOT, 'data', 'catalog-backup.csv');
const OUT = resolve(ROOT, 'data', 'discovery', 'catalog-series.json');
const DRY_RUN = process.argv.includes('--dry-run');

function main(): void {
	const rows: SeriesRow[] = parseBackup(readFileSync(BACKUP, 'utf-8')).map((r) => {
		// Fixes are keyed by id (apply writes by id + slug), so every row needs one.
		if (!r.id) throw new Error(`backup row "${r.slug}" has no id`);
		return {
			id: r.id,
			slug: r.slug,
			title: r.title,
			series_name: r.series_name ?? null,
			series_order: r.series_order ?? null,
			date_published: r.date_published ?? null,
		};
	});
	const asOf = new Date().toLocaleDateString('en-CA'); // local YYYY-MM-DD
	const cs = buildSeriesChangeset(rows, asOf);

	const renames = cs.series_fixes.filter((f) => f.before.series_name !== f.after.series_name);
	const orders = cs.series_fixes.filter((f) => f.before.series_order !== f.after.series_order);
	const held = cs.unresolved.reduce((n, h) => n + h.slugs.length, 0);
	process.stdout.write(
		`catalog-series — ${rows.length} rows · ${cs.series_fixes.length} fixes (${renames.length} renames, ${orders.length} orders) · ${held} rows unresolved in ${cs.unresolved.length} groups\n`,
	);
	if (DRY_RUN) return;
	writeFileSync(OUT, `${JSON.stringify(cs, null, 2)}\n`);
	process.stdout.write(`Wrote ${OUT.replace(`${ROOT}/`, '')}\n`);
}

main();
