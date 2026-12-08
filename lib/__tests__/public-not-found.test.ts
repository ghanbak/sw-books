import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';

// Unknown public URLs showed Next's bare 404 under the admin title, with no way home (#496).
// The page is rendered for real (plain function calls; no react-dom in the root install).

const APP = resolve(__dirname, '../../admin/app');
const NOT_FOUND = 'not-found.tsx';
const ADMIN_NOT_FOUND = 'admin/books/[slug]/not-found.tsx';

// A missing file reads as empty so it fails on the assertions below.
function read(path: string) {
	const file = resolve(APP, path);
	return existsSync(file) ? readFileSync(file, 'utf8') : '';
}

vi.mock('next/link', () => ({ default: 'a' }));
vi.mock('../../admin/node_modules/next/link.js', () => ({ default: 'a' }));

const METADATA = /export const metadata(?::\s*Metadata)?\s*=\s*\{([^}]*)\}/s;
const metaBlock = (path: string) => METADATA.exec(read(path))?.[1] ?? '';
const field = (path: string, name: 'title' | 'description') =>
	new RegExp(`\\b${name}:\\s*'([^']*)'`).exec(metaBlock(path))?.[1] ?? '';

type El = { type: unknown; props: Record<string, unknown> };

const isEl = (n: unknown): n is El => typeof n === 'object' && n !== null && 'props' in n;

// Expands function components and collects every host element.
function hostElements(node: unknown): El[] {
	if (Array.isArray(node)) return node.flatMap(hostElements);
	if (!isEl(node)) return [];
	if (typeof node.type === 'function') return hostElements(node.type(node.props));
	return [node, ...hostElements(node.props.children)];
}

async function renderNotFound(): Promise<El[]> {
	if (!existsSync(resolve(APP, NOT_FOUND))) return [];
	const mod = (await import(/* @vite-ignore */ resolve(APP, NOT_FOUND))) as {
		default: () => unknown;
	};
	return hostElements(mod.default());
}

describe('public not-found page (#496)', () => {
	it('is a server component that renders inside InfoPage', () => {
		const src = read(NOT_FOUND);
		expect(src).toMatch(/export default function \w+/);
		expect(src).not.toMatch(/['"]use client['"]/);
		expect(src).toMatch(
			/import\s*\{[^}]*\bInfoPage\b[^}]*\}\s*from\s*'\.\/_components\/info-page'/,
		);
		expect(src).toMatch(/<InfoPage\s+title=/);
	});

	it('renders exactly one h1', async () => {
		const h1s = (await renderNotFound()).filter((el) => el.type === 'h1');
		expect(h1s.map((el) => el.props.children)).toEqual(['Page not found']);
	});

	it('links home, to support and to the privacy policy', async () => {
		const hrefs = (await renderNotFound()).map((el) => el.props.href);
		expect(hrefs).toEqual(expect.arrayContaining(['/', '/support', '/privacy']));
	});

	it('has a public title and description', () => {
		expect(field(NOT_FOUND, 'title')).toBe('Page not found — Ossus Archives');
		expect(field(NOT_FOUND, 'description')).not.toBe('');
		expect(metaBlock(NOT_FOUND)).not.toMatch(/admin|local catalog/i);
	});

	it('root layout defaults carry no admin wording', () => {
		expect(field('layout.tsx', 'title')).toMatch(/^Ossus Archives/);
		expect(field('layout.tsx', 'description')).not.toBe('');
		expect(metaBlock('layout.tsx')).not.toMatch(/admin|catalog management/i);
	});

	it('admin layout keeps its own title default and template', () => {
		const src = read('admin/layout.tsx');
		expect(src).toMatch(/\bdefault:\s*'Ossus Archives — Admin'/);
		expect(src).toMatch(/\btemplate:\s*'%s — Ossus Archives Admin'/);
	});

	it('admin book 404 keeps its own title and Catalog link', () => {
		expect(field(ADMIN_NOT_FOUND, 'title')).toBe('Book not found');
		expect(read(ADMIN_NOT_FOUND)).toMatch(/<Link\s+href="\/admin\/books"\s*>/);
		expect(read(ADMIN_NOT_FOUND)).not.toMatch(/InfoPage/);
	});
});
