import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import {
	AuthApiError,
	type AuthChangeEvent,
	AuthRetryableFetchError,
	type Session,
	createClient,
} from '@supabase/supabase-js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const URL_ = 'http://127.0.0.1:9';
const KEY = 'sb-127-auth-token';

const mocks = vi.hoisted(() => ({
	store: new Map<string, string>(),
	getItem: vi.fn(),
	getUser: vi.fn(),
	updateUser: vi.fn(),
}));

vi.mock('@react-native-async-storage/async-storage', () => ({
	default: {
		getItem: mocks.getItem,
		setItem: async (key: string, value: string) => void mocks.store.set(key, value),
		removeItem: async (key: string) => void mocks.store.delete(key),
	},
}));
vi.mock('@react-native-google-signin/google-signin', () => ({ GoogleSignin: {} }));
vi.mock('expo-apple-authentication', () => ({ AppleAuthenticationScope: {} }));
vi.mock('expo-crypto', () => ({ CryptoDigestAlgorithm: {} }));
vi.mock('./supabase', () => ({
	supabase: { auth: { getUser: mocks.getUser, updateUser: mocks.updateUser } },
}));

import AsyncStorage from '@react-native-async-storage/async-storage';

import { resolveInitialSession } from './auth';
import {
	authStorageKey,
	createSessionGate,
	isRestoredSession,
	parseStoredSession,
	requestSession,
} from './session-restore';

const makeSession = (id = 'luke', expiresIn = -3600) =>
	({
		access_token: `access-${id}`,
		refresh_token: `refresh-${id}`,
		token_type: 'bearer',
		expires_in: 3600,
		expires_at: Math.floor(Date.now() / 1000) + expiresIn,
		user: { id, user_metadata: {}, identities: [] },
	}) as unknown as Session;

const never = () => new Promise<never>(() => {});
const retryable = () => new AuthRetryableFetchError('Network request failed', 0);
const revoked = () => new AuthApiError('Invalid Refresh Token', 400, 'refresh_token_not_found');
const failed = (error: unknown) => async () => ({ data: { session: null }, error });

/** Whether (and to what) a promise has settled, without waiting for it. */
function watch<T>(promise: PromiseLike<T>) {
	const state: { done: boolean; value?: T } = { done: false };
	promise.then((value) => Object.assign(state, { done: true, value }));
	return state;
}

beforeEach(() => {
	vi.clearAllMocks();
	vi.useFakeTimers();
	vi.stubEnv('EXPO_PUBLIC_SUPABASE_URL', URL_);
	vi.spyOn(console, 'warn').mockImplementation(() => {});
	vi.spyOn(console, 'error').mockImplementation(() => {});
	mocks.store.clear();
	mocks.store.set(KEY, JSON.stringify(makeSession()));
	mocks.store.set(
		'pendingAppleName',
		JSON.stringify({ appleUserId: 'apple-luke', name: 'Luke Skywalker' }),
	);
	mocks.getItem.mockImplementation(async (key: string) => mocks.store.get(key) ?? null);
	mocks.getUser.mockResolvedValue({ data: { user: null } });
});

afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllEnvs();
	vi.restoreAllMocks();
});

describe('resolveInitialSession', () => {
	it('restores the stored session within 5s when getSession hangs', async () => {
		const result = watch(resolveInitialSession(never));
		await vi.advanceTimersByTimeAsync(5_000);
		expect(result.done).toBe(true);
		expect(result.value?.user.id).toBe('luke');
		expect(isRestoredSession(result.value ?? null)).toBe(true);
	});

	it('waits for a refresh that takes a few seconds', async () => {
		const fresh = makeSession('luke', 3600);
		const slow = () =>
			new Promise<{ data: { session: Session } }>((done) =>
				setTimeout(() => done({ data: { session: fresh } }), 3_500),
			);
		const result = watch(resolveInitialSession(slow));
		await vi.advanceTimersByTimeAsync(3_500);
		expect(result.value).toBe(fresh);
		expect(isRestoredSession(fresh)).toBe(false);
	});

	it('restores at once on a retryable error', async () => {
		const result = watch(resolveInitialSession(failed(retryable())));
		await vi.advanceTimersByTimeAsync(0);
		expect(result.value?.user.id).toBe('luke');
	});

	it.each([
		['a revoked token', revoked()],
		['an unknown error', new Error('boom')],
		['no error', null],
	])('resolves null without reading storage for %s', async (_label, error) => {
		const result = watch(resolveInitialSession(failed(error)));
		await vi.advanceTimersByTimeAsync(0);
		expect(result).toEqual({ done: true, value: null });
		expect(mocks.getItem).not.toHaveBeenCalled();
	});

	it('resolves null within 5s when the storage read hangs too', async () => {
		mocks.getItem.mockImplementation(never);
		const result = watch(resolveInitialSession(never));
		await vi.advanceTimersByTimeAsync(5_000);
		expect(result).toEqual({ done: true, value: null });
	});

	it('resolves null when the storage read rejects', async () => {
		mocks.getItem.mockRejectedValue(new Error('disk full'));
		const result = watch(resolveInitialSession(failed(retryable())));
		await vi.advanceTimersByTimeAsync(0);
		expect(result).toEqual({ done: true, value: null });
	});

	it('never flushes the pending Apple name for a restored session', async () => {
		resolveInitialSession(never);
		resolveInitialSession(failed(retryable()));
		await vi.advanceTimersByTimeAsync(60_000);
		expect(mocks.getItem).toHaveBeenCalledWith(KEY);
		expect(mocks.getItem).not.toHaveBeenCalledWith('pendingAppleName');
		expect(mocks.getUser).not.toHaveBeenCalled();
	});

	it('never logs a token', async () => {
		mocks.getItem.mockRejectedValue(new Error('row: access-luke refresh-luke'));
		resolveInitialSession(failed(retryable()));
		await vi.advanceTimersByTimeAsync(0);
		expect(JSON.stringify(vi.mocked(console.warn).mock.calls)).not.toMatch(/access-|refresh-/);
	});
});

describe('parseStoredSession', () => {
	it('accepts what auth-js stores', () => {
		expect(parseStoredSession(JSON.stringify(makeSession()))?.user.id).toBe('luke');
	});

	it.each([
		['nothing', null],
		['an empty string', ''],
		['broken JSON', '{"access_token":'],
		['JSON null', 'null'],
		['a string', '"x"'],
		['an array', '[]'],
		['no access token', JSON.stringify({ ...makeSession(), access_token: undefined })],
		['an empty refresh token', JSON.stringify({ ...makeSession(), refresh_token: '' })],
		['a text expiry', JSON.stringify({ ...makeSession(), expires_at: '1' })],
		['no user', JSON.stringify({ ...makeSession(), user: null })],
		['a user with no id', JSON.stringify({ ...makeSession(), user: {} })],
	])('rejects %s', (_label, raw) => {
		expect(parseStoredSession(raw)).toBeNull();
	});
});

describe('createSessionGate', () => {
	const open = () => {
		const state: { session: Session | null } = { session: null };
		const gate = createSessionGate((session) => {
			state.session = session;
		});
		return { state, gate };
	};
	const luke = makeSession();
	const leia = makeSession('leia', 3600);

	it('a null INITIAL_SESSION keeps the restored session, SIGNED_OUT clears it', () => {
		const { state, gate } = open();
		gate.onInitial(luke);
		gate.onEvent('INITIAL_SESSION', null);
		expect(state.session).toBe(luke);
		gate.onEvent('SIGNED_OUT', null);
		expect(state.session).toBeNull();
	});

	it('a null INITIAL_SESSION first does not block the launch result', () => {
		const { state, gate } = open();
		gate.onEvent('INITIAL_SESSION', null);
		gate.onInitial(luke);
		expect(state.session).toBe(luke);
	});

	it.each([
		['SIGNED_OUT', null],
		['SIGNED_IN', leia],
		['INITIAL_SESSION', leia],
	] as [AuthChangeEvent, Session | null][])(
		'a launch result after %s is dropped',
		(event, session) => {
			const { state, gate } = open();
			gate.onEvent(event, session);
			gate.onInitial(luke);
			expect(state.session).toBe(session);
		},
	);

	it('does nothing after stop', () => {
		const { state, gate } = open();
		gate.stop();
		gate.onInitial(luke);
		gate.onEvent('SIGNED_IN', leia);
		expect(state.session).toBeNull();
	});
});

describe('requestSession', () => {
	it('times out instead of waiting for the refresh loop', async () => {
		const result = watch(requestSession(never));
		await vi.advanceTimersByTimeAsync(5_000);
		expect(result.value).toBe('timeout');
	});

	it.each([
		['ready', async () => ({ error: null })],
		['ready', async () => ({ error: revoked() })],
		['unavailable', async () => ({ error: retryable() })],
		['unavailable', () => Promise.reject(new Error('disk full'))],
	])('%s', async (expected, getSession) => {
		const result = watch(requestSession(getSession as () => Promise<{ error: unknown }>));
		await vi.advanceTimersByTimeAsync(0);
		expect(result.value).toBe(expected);
	});
});

describe('with the installed supabase-js client', () => {
	let online: 'offline' | 'ok' | 'revoked';
	let fetches: { url: string; auth: string | null }[];

	function launch() {
		const client = createClient(URL_, 'anon-key', {
			auth: {
				storage: AsyncStorage,
				storageKey: authStorageKey(URL_),
				autoRefreshToken: true,
				persistSession: true,
				detectSessionInUrl: false,
			},
			global: {
				fetch: async (input, init) => {
					const auth = new Headers(init?.headers).get('Authorization');
					fetches.push({ url: String(input), auth });
					if (online === 'offline') throw new TypeError('Network request failed');
					if (String(input).includes('/rest/')) return Response.json([]);
					if (online === 'ok') return Response.json(makeSession('luke', 3600));
					return Response.json(
						{ code: 'refresh_token_not_found', message: 'Invalid Refresh Token' },
						{ status: 400, headers: { 'X-Supabase-Api-Version': '2024-01-01' } },
					);
				},
			},
		});
		const state = { session: null as Session | null, loading: true };
		const events: [string, boolean][] = [];
		const gate = createSessionGate((session) => {
			state.session = session;
		});
		resolveInitialSession(() => client.auth.getSession()).then((initial) => {
			gate.onInitial(initial);
			state.loading = false;
		});
		client.auth.onAuthStateChange((event, session) => {
			events.push([event, session !== null]);
			gate.onEvent(event, session);
		});
		return { client, state, events };
	}

	beforeEach(() => {
		online = 'offline';
		fetches = [];
	});

	it('uses the library default storage key', () => {
		for (const url of [URL_, 'https://abcd.supabase.co', ' https://Abcd.supabase.co/ ']) {
			const client = createClient(url, 'anon-key', { auth: { autoRefreshToken: false } });
			expect(authStorageKey(url)).toBe((client as unknown as { storageKey: string }).storageKey);
		}
	});

	it('offline: signed in within 5s, and still after the null INITIAL_SESSION', async () => {
		const { state, events } = launch();
		await vi.advanceTimersByTimeAsync(5_000);
		expect(state).toMatchObject({ loading: false, session: { user: { id: 'luke' } } });
		expect(events).toEqual([]);
		await vi.advanceTimersByTimeAsync(90_000);
		expect(events).toContainEqual(['INITIAL_SESSION', false]);
		expect(state.session?.user.id).toBe('luke');
		expect(mocks.store.has(KEY)).toBe(true);
	});

	it('a refresh that succeeds later confirms the restored session', async () => {
		const { state, events } = launch();
		await vi.advanceTimersByTimeAsync(5_000);
		expect(isRestoredSession(state.session)).toBe(true);
		online = 'ok';
		await vi.advanceTimersByTimeAsync(60_000);
		expect(events).toContainEqual(['TOKEN_REFRESHED', true]);
		expect(isRestoredSession(state.session)).toBe(false);
		expect(state.session?.user.id).toBe('luke');
	});

	it('a token found revoked later signs out', async () => {
		const { state, events } = launch();
		await vi.advanceTimersByTimeAsync(5_000);
		expect(state.session).not.toBeNull();
		online = 'revoked';
		await vi.advanceTimersByTimeAsync(60_000);
		expect(events).toContainEqual(['SIGNED_OUT', false]);
		expect(state.session).toBeNull();
		expect(mocks.store.has(KEY)).toBe(false);
	});

	it('a token revoked before launch goes to login', async () => {
		online = 'revoked';
		const { state } = launch();
		await vi.advanceTimersByTimeAsync(5_000);
		expect(state).toEqual({ loading: false, session: null });
	});

	it('signing out offline ends the restored session for good', async () => {
		const { client, state } = launch();
		await vi.advanceTimersByTimeAsync(5_000);
		const auth = client.auth as unknown as { _removeSession(): Promise<void> };
		await auth._removeSession();
		expect(state.session).toBeNull();
		await vi.advanceTimersByTimeAsync(90_000);
		expect(state.session).toBeNull();
	});

	it('auth unreachable: the library would send the anon key, so the shelf read must not run', async () => {
		const { client } = launch();
		const read = watch(
			client
				.from('user_books')
				.select('*')
				.then((r) => r),
		);
		const ready = watch(requestSession(() => client.auth.getSession()));
		await vi.advanceTimersByTimeAsync(5_000);
		expect(ready.value).toBe('timeout');
		expect(read.done).toBe(false);
		await vi.advanceTimersByTimeAsync(120_000);
		const rest = fetches.filter((f) => f.url.includes('/rest/'));
		expect(rest.length).toBeGreaterThan(0);
		expect(new Set(rest.map((f) => f.auth))).toEqual(new Set(['Bearer anon-key']));
	});
});

describe('wiring', () => {
	const read = (file: string) => readFileSync(resolve(__dirname, file), 'utf8');

	it('AuthProvider sends the launch result and every event through one gate', () => {
		const body = read('auth.tsx').match(/export function AuthProvider\([\s\S]*?\n\}\n/)?.[0] ?? '';
		expect(body).toMatch(/const gate = createSessionGate\(\s*setSession\s*,?\s*\)/);
		expect(body).toMatch(/gate\.onInitial\(\s*initialSession\s*,?\s*\)/);
		expect(body).toMatch(/gate\.onEvent\(\s*event,\s*newSession\s*,?\s*\)/);
		expect(body).toMatch(/gate\.stop\(\s*\);\s*subscription\.unsubscribe\(\s*\)/);
		expect(body).toMatch(/restored:\s*isRestoredSession\(\s*session\s*,?\s*\)/);
		expect(body).not.toMatch(/setSession\((?!\s*\))/);
	});

	it('the client stores under the key the restore reads', () => {
		expect(read('supabase.ts')).toMatch(/storageKey:\s*authStorageKey\(\s*supabaseUrl\s*,?\s*\)/);
	});

	it('catalog and shelf reads check the token first and refetch once confirmed', () => {
		const src = read('hooks.tsx');
		const books = src.match(/const fetchBooks = [\s\S]*?\n\t\}, \[\]\);/)?.[0] ?? '';
		expect(books).toMatch(/requestSession\([\s\S]*?=== 'timeout'[\s\S]*?fetchAllCatalogBooks\(/);
		const shelf = src.match(/const fetchUserBooks = [\s\S]*?\n\t\}, \[writes\]\);/)?.[0] ?? '';
		expect(shelf).toMatch(
			/requestSession\([\s\S]*?if \(!isCurrent\(\)\) return;[\s\S]*?!== 'ready'[\s\S]*?return;[\s\S]*?from\('user_books'\)/,
		);
		expect(src).toMatch(/useSessionConfirmed\(\s*fetchBooks\s*\)/);
		expect(src).toMatch(/useSessionConfirmed\(\s*fetchUserBooks\s*\)/);
	});
});
