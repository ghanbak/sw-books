import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { ReactElement, ReactNode } from 'react';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// #494: ErrorState speaks its error and marks its title as a header. No RN renderer in the node
// env, so ErrorState runs as a plain function against a minimal useRef/useEffect that keeps
// values across renders, compares deps and runs cleanups.
const h = vi.hoisted(() => ({
	slots: [] as { current?: unknown; deps?: unknown[]; cleanup?: unknown }[],
	index: 0,
	pending: [] as (() => void)[],
	focused: true,
	announce: vi.fn(),
}));

vi.mock('react', () => {
	const next = () => {
		const i = h.index++;
		h.slots[i] ??= {};
		return h.slots[i];
	};
	return {
		useRef: (initial: unknown) => {
			const slot = next();
			if (!('current' in slot)) slot.current = initial;
			return slot;
		},
		useEffect: (fn: () => unknown, deps?: unknown[]) => {
			const slot = next();
			const prev = slot.deps;
			if (deps && prev && deps.every((d, i) => Object.is(d, prev[i]))) return;
			h.pending.push(() => {
				if (typeof slot.cleanup === 'function') slot.cleanup();
				slot.deps = deps;
				slot.cleanup = fn();
			});
		},
	};
});
vi.mock('react-native', () => ({
	Pressable: 'Pressable',
	View: 'View',
	StyleSheet: { create: (s: unknown) => s },
}));
vi.mock('expo-router', () => ({ useIsFocused: () => h.focused }));
vi.mock('@/components/ui/text', () => ({ Text: 'Text' }));
vi.mock('@/hooks/useAccessibility', () => ({ announce: h.announce }));

import { ErrorState } from '@/components/error-state';
import { ERROR_ANNOUNCE_DELAY_MS, errorAnnouncement } from '@/lib/error-announcement';

type Props = Parameters<typeof ErrorState>[0];

function render(props: Props) {
	h.index = 0;
	const tree = ErrorState(props);
	for (const run of h.pending.splice(0)) run();
	return tree;
}

function unmount() {
	for (const slot of h.slots) if (typeof slot.cleanup === 'function') slot.cleanup();
	h.slots = [];
}

const settle = () => vi.advanceTimersByTime(5000);

beforeEach(() => {
	vi.useFakeTimers();
	h.slots = [];
	h.pending = [];
	h.focused = true;
	h.announce.mockReset();
});
afterEach(() => {
	vi.useRealTimers();
});

describe('errorAnnouncement', () => {
	it('is the title alone without a message', () => {
		expect(errorAnnouncement("Couldn't load this book")).toBe("Couldn't load this book");
		expect(errorAnnouncement('Oops', null)).toBe('Oops');
		expect(errorAnnouncement('Oops', '')).toBe('Oops');
	});

	it('adds the message after the title', () => {
		expect(errorAnnouncement('Oops', 'Check your connection.')).toBe(
			'Oops. Check your connection.',
		);
	});
});

describe('ErrorState announcement', () => {
	it('speaks the title and message once, after the delay', () => {
		render({ title: 'Oops', message: 'Offline.' });
		vi.advanceTimersByTime(599);
		expect(h.announce).not.toHaveBeenCalled();
		vi.advanceTimersByTime(1);
		expect(h.announce.mock.calls).toEqual([['Oops. Offline.']]);
	});

	it('speaks the default title', () => {
		render({});
		settle();
		expect(h.announce.mock.calls).toEqual([['Something went wrong']]);
	});

	it('says nothing when it unmounts before the delay', () => {
		render({ title: 'Oops' });
		vi.advanceTimersByTime(300);
		unmount();
		settle();
		expect(h.announce).not.toHaveBeenCalled();
		expect(vi.getTimerCount()).toBe(0);
	});

	it('does not repeat, or restart its timer, on a re-render with the same copy', () => {
		render({ title: 'Oops', message: 'Offline.', onRetry: () => {} });
		vi.advanceTimersByTime(300);
		render({ title: 'Oops', message: 'Offline.', onRetry: () => {} });
		vi.advanceTimersByTime(300);
		expect(h.announce).toHaveBeenCalledTimes(1);
		render({ title: 'Oops', message: 'Offline.', onRetry: () => {} });
		settle();
		expect(h.announce).toHaveBeenCalledTimes(1);
	});

	it('speaks changed copy while mounted', () => {
		render({ title: 'Oops', message: 'Offline.' });
		settle();
		render({ title: 'Oops', message: 'Server error.' });
		settle();
		render({ title: 'Other', message: 'Server error.' });
		settle();
		expect(h.announce.mock.calls).toEqual([
			['Oops. Offline.'],
			['Oops. Server error.'],
			['Other. Server error.'],
		]);
	});

	it('speaks only the latest copy when it changes before the delay', () => {
		render({ title: 'First' });
		vi.advanceTimersByTime(300);
		render({ title: 'Second' });
		settle();
		expect(h.announce.mock.calls).toEqual([['Second']]);
	});

	it('speaks again after a remount (Retry failed again)', () => {
		render({ title: 'Oops' });
		settle();
		unmount();
		render({ title: 'Oops' });
		settle();
		expect(h.announce).toHaveBeenCalledTimes(2);
	});

	it('stays silent on a hidden screen, then speaks when it is first shown', () => {
		h.focused = false;
		render({ title: 'Oops' });
		settle();
		expect(h.announce).not.toHaveBeenCalled();
		h.focused = true;
		render({ title: 'Oops' });
		settle();
		expect(h.announce).toHaveBeenCalledTimes(1);
	});

	it('drops a pending announcement when the screen is left', () => {
		render({ title: 'Oops' });
		vi.advanceTimersByTime(300);
		h.focused = false;
		render({ title: 'Oops' });
		settle();
		expect(h.announce).not.toHaveBeenCalled();
	});

	it('does not repeat when the screen is left and shown again', () => {
		render({ title: 'Oops' });
		settle();
		h.focused = false;
		render({ title: 'Oops' });
		h.focused = true;
		render({ title: 'Oops' });
		settle();
		expect(h.announce).toHaveBeenCalledTimes(1);
	});
});

describe('ErrorState wiring', () => {
	const src = readFileSync(resolve(__dirname, '../components/error-state.tsx'), 'utf8');

	it.each(['screen', 'inline'] as const)('only the %s title is a header', (variant) => {
		const tree = render({ title: 'Oops', message: 'Offline.', variant, onRetry: () => {} });
		const children = (tree.props as { children: ReactNode[] }).children as ReactElement<{
			accessibilityRole?: string;
			children?: ReactNode;
		}>[];
		expect(
			children.map((c) => [
				c.type,
				c.props.accessibilityRole,
				c.type === 'Text' ? c.props.children : null,
			]),
		).toEqual([
			['Text', 'header', 'Oops'],
			['Text', undefined, 'Offline.'],
			['Pressable', 'button', null],
		]);
	});

	it('matches the delay the other announcing screens use', () => {
		for (const path of ['../app/(tabs)/search/index.tsx', '../app/characters/[id].tsx']) {
			const screen = readFileSync(resolve(__dirname, path), 'utf8');
			const delay = screen.match(/ANNOUNCE_DELAY_MS\s*=\s*(\d+)/)?.[1];
			expect(Number(delay)).toBe(ERROR_ANNOUNCE_DELAY_MS);
		}
	});

	it('uses the shared copy helper and delay', () => {
		expect(src).toMatch(/errorAnnouncement\(\s*title,\s*message,?\s*\)/);
		expect(src).toMatch(/setTimeout\([\s\S]*?,\s*ERROR_ANNOUNCE_DELAY_MS,?\s*\)/);
	});
});
