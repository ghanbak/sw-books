import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

// ws must stay on patched lines for GHSA-37g9-w4hg-h9qr (#509).
const ROOT = resolve(__dirname, '../..');
const FLOORS: Record<number, [number, number, number]> = {
	7: [7, 5, 14],
	8: [8, 23, 0],
};

type Lock = { packages: Record<string, { version?: string }> };
type Pkg = { overrides: Record<string, string> };

const lock: Lock = JSON.parse(readFileSync(resolve(ROOT, 'package-lock.json'), 'utf8'));
const pkg: Pkg = JSON.parse(readFileSync(resolve(ROOT, 'package.json'), 'utf8'));

function parse(version: string): [number, number, number] {
	const [major, minor, patch] = version
		.replace(/^[\^~]/, '')
		.split('.')
		.map(Number);
	return [major, minor, patch];
}

function atLeast(version: string, floor: [number, number, number]) {
	const v = parse(version);
	for (let i = 0; i < 3; i++) {
		if (v[i] !== floor[i]) return v[i] > floor[i];
	}
	return true;
}

const wsEntries = Object.entries(lock.packages).filter(
	([path]) => path === 'node_modules/ws' || path.endsWith('/node_modules/ws'),
);

describe('ws override floors (#509)', () => {
	it('lock contains ws entries', () => {
		expect(wsEntries.length).toBeGreaterThan(0);
	});

	it.each(wsEntries)('%s is on a patched version', (_path, entry) => {
		const version = entry.version ?? '';
		const floor = FLOORS[parse(version)[0]];
		expect(floor, `unexpected ws major in ${version}`).toBeDefined();
		expect(atLeast(version, floor), `ws ${version} below ${floor.join('.')}`).toBe(true);
	});

	it.each([
		['ws@7', FLOORS[7]],
		['ws@8', FLOORS[8]],
	] as const)('package.json override %s floor is patched', (key, floor) => {
		const range = pkg.overrides[key] ?? '';
		expect(range).toMatch(/^\^\d+\.\d+\.\d+$/);
		expect(atLeast(range, floor), `${key} ${range} below ${floor.join('.')}`).toBe(true);
	});
});
