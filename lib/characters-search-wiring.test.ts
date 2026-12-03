import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const screen = readFileSync(resolve(__dirname, '..', 'app', 'characters', '[id].tsx'), 'utf-8');

describe('Characters sheet search wiring', () => {
	it('decides whether it is searching with the matcher’s normalization', () => {
		expect
			.soft(screen)
			.toMatch(/const normalizedQuery\s*=\s*normalizeCharacterSearch\(\s*deferredQuery,?\s*\);/);
		expect.soft(screen).toMatch(/const searching\s*=\s*normalizedQuery\s*!==\s*'';/);
		expect.soft(screen).not.toMatch(/\bnormalizeSearch\b/);
	});

	it('filters rows with the same deferred query', () => {
		expect(screen).toMatch(
			/buildCharacterRows\(\s*enrichment\.appearances,\s*deferredQuery,?\s*\)/,
		);
	});

	it('re-announces a new query with the same count, and only a new normalized query', () => {
		const effects = [...screen.matchAll(/useEffect\(\(\) => \{([\s\S]*?)\n\t\}, \[([^\]]*)\]\);/g)];
		const announcing = effects.filter(([, body]) => /\bannounce\(/.test(body));
		expect(announcing).toHaveLength(1);

		const [, body, depList] = announcing[0];
		const deps = depList
			.split(',')
			.map((dep) => dep.trim())
			.filter(Boolean)
			.sort();
		// Not `query` / `deferredQuery`: a case change or trailing space must stay quiet.
		expect.soft(deps).toEqual(['matches', 'normalizedQuery']);
		// An empty query returns before any announcement is scheduled.
		expect.soft(body.trim()).toMatch(/^if \(normalizedQuery === ''\) return;/);
	});
});
