import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const screen = readFileSync(resolve(__dirname, '..', 'app', 'characters', '[id].tsx'), 'utf-8');

describe('Characters sheet search wiring', () => {
	it('decides whether it is searching with the matcher’s normalization', () => {
		expect
			.soft(screen)
			.toMatch(
				/const searching\s*=\s*normalizeCharacterSearch\(\s*deferredQuery,?\s*\)\s*!==\s*''/,
			);
		expect.soft(screen).not.toMatch(/\bnormalizeSearch\b/);
	});

	it('filters rows with the same deferred query', () => {
		expect(screen).toMatch(
			/buildCharacterRows\(\s*enrichment\.appearances,\s*deferredQuery,?\s*\)/,
		);
	});
});
