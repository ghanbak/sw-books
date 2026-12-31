import type { Session } from '@supabase/supabase-js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// #627. The app's real auth.tsx, account.ts, auth-fetch.ts and supabase.ts, with the installed
// auth-js. Only storage, the network and the native SDKs are fake.
const KEY = 'sb-127-auth-token';
const PENDING = 'pendingAppleName';
const LUKE_PENDING = JSON.stringify({ appleUserId: 'apple-luke', name: 'Luke Skywalker' });
/** The sign-out deadline, plus the bounded Google call. */
const LIMIT_MS = 5_000;
const STALL_MS = 12_000;

const mocks = vi.hoisted(() => ({
	store: new Map<string, string>(),
	storageMs: 0,
	signInAsync: vi.fn(),
}));

vi.mock('@react-native-async-storage/async-storage', () => {
	const op = async <T>(run: () => T): Promise<T> => {
		if (mocks.storageMs) await new Promise((done) => setTimeout(done, mocks.storageMs));
		return run();
	};
	const { store } = mocks;
	return {
		default: {
			getItem: (key: string) => op(() => store.get(key) ?? null),
			setItem: (key: string, value: string) => op(() => void store.set(key, value)),
			removeItem: (key: string) => op(() => void store.delete(key)),
			getAllKeys: () => op(() => [...store.keys()]),
			multiRemove: (keys: string[]) => op(() => void keys.map((key) => store.delete(key))),
		},
	};
});
vi.mock('react-native-url-polyfill/auto', () => ({}));
vi.mock('@react-native-google-signin/google-signin', () => ({
	GoogleSignin: { hasPreviousSignIn: () => false },
}));
vi.mock('expo-apple-authentication', () => ({
	AppleAuthenticationScope: { FULL_NAME: 0, EMAIL: 1 },
	signInAsync: mocks.signInAsync,
}));
vi.mock('expo-crypto', () => ({
	CryptoDigestAlgorithm: { SHA256: 'SHA-256' },
	randomUUID: () => 'raw-nonce',
	digestStringAsync: async () => 'hashed-nonce',
}));

type Metadata = { full_name?: string };
const makeUser = (id: string, user_metadata: Metadata = {}) => ({
	id,
	user_metadata,
	identities: [{ provider: 'apple', id: `${id}-row`, identity_data: { sub: `apple-${id}` } }],
});
const makeSession = (id: string, expiresIn = 3600) => ({
	access_token: `access-${id}`,
	refresh_token: `refresh-${id}`,
	token_type: 'bearer',
	expires_in: expiresIn,
	expires_at: Math.floor(Date.now() / 1000) + expiresIn,
	user: makeUser(id),
});
const authError = (status: number, code: string) =>
	Response.json(
		{ code, message: code },
		{ status, headers: { 'X-Supabase-Api-Version': '2024-01-01' } },
	);

/** How long each answer takes. */
let delay: { lookup: number; save: number; refresh: number; logout: number };
let requests: string[];
/** Accounts the server no longer has. */
let deleted: Set<string>;
let signingIn: string;

const stored = () => JSON.parse(mocks.store.get(KEY) ?? 'null')?.user?.id ?? null;
const saves = () => requests.filter((r) => r.startsWith('PUT user'));
const LUKES_SAVE = 'PUT user access-luke {"full_name":"Luke Skywalker"}';

function watch<T>(promise: Promise<T>) {
	const state: { done: boolean; value?: T } = { done: false };
	promise.then(
		(value) => Object.assign(state, { done: true, value }),
		() => Object.assign(state, { done: true }),
	);
	return state;
}

/** Loads the app the way AuthProvider does. */
async function launch() {
	const { supabase } = await import('./supabase');
	const auth = await import('./auth');
	const account = await import('./account');
	const { createSessionGate } = await import('./session-restore');
	const events: string[] = [];
	const ui = { user: null as string | null };
	const gate = createSessionGate((session: Session | null) => {
		ui.user = session?.user.id ?? null;
	});
	auth.resolveInitialSession(() => supabase.auth.getSession()).then(gate.onInitial);
	supabase.auth.onAuthStateChange((event, session) => {
		events.push(`${event}:${session?.user.id ?? null}`);
		gate.onEvent(event, session);
	});
	await vi.advanceTimersByTimeAsync(0);
	return { supabase, auth, account, events, ui };
}
type App = Awaited<ReturnType<typeof launch>>;

/** Luke is signed in and an earlier save of his Apple name failed. */
function lukeHasAnUnsavedName(expiresIn = 3600) {
	mocks.store.set(KEY, JSON.stringify(makeSession('luke', expiresIn)));
	mocks.store.set(PENDING, LUKE_PENDING);
}

async function appleSignIn(app: App, id: string, fullName: object | null = null) {
	signingIn = id;
	mocks.signInAsync.mockResolvedValue({
		user: `apple-${id}`,
		identityToken: `apple-token-${id}`,
		fullName,
	});
	const result = watch(app.auth.signInWithApple());
	await vi.advanceTimersByTimeAsync(50);
	return result;
}

async function signOutGivesUp(app: App) {
	const result = watch(app.account.signOut());
	await vi.advanceTimersByTimeAsync(LIMIT_MS);
	expect(result).toEqual({ done: true, value: { error: null } });
	expect(stored()).toBeNull();
	expect(app.ui.user).toBeNull();
}

async function leiaSignsIn(app: App) {
	signingIn = 'leia';
	const result = watch(
		app.supabase.auth.signInWithIdToken({ provider: 'google', token: 'google-token' }),
	);
	await vi.advanceTimersByTimeAsync(50);
	expect(result.done).toBe(true);
	expect(stored()).toBe('leia');
}

beforeEach(() => {
	vi.clearAllMocks();
	vi.resetModules();
	vi.useFakeTimers();
	vi.stubEnv('EXPO_PUBLIC_SUPABASE_URL', 'http://127.0.0.1:9');
	vi.stubEnv('EXPO_PUBLIC_SUPABASE_ANON_KEY', 'anon-key');
	vi.spyOn(console, 'error').mockImplementation(() => {});
	mocks.store.clear();
	mocks.storageMs = 0;
	delay = { lookup: 0, save: 0, refresh: 0, logout: 0 };
	requests = [];
	deleted = new Set();
	const answer = (ms: number, response: Response) =>
		ms ? new Promise<Response>((done) => setTimeout(() => done(response), ms)) : response;
	vi.stubGlobal('fetch', async (input: unknown, init?: RequestInit) => {
		const url = new URL(String(input));
		const token = new Headers(init?.headers).get('Authorization')?.replace('Bearer ', '') ?? '';
		const id = token.replace('access-', '');
		switch (`${init?.method} ${url.pathname}${url.searchParams.get('grant_type') ?? ''}`) {
			case 'POST /auth/v1/tokenid_token':
				return Response.json(makeSession(signingIn));
			case 'POST /auth/v1/tokenrefresh_token':
				requests.push(`refresh ${init?.body}`);
				return answer(delay.refresh, Response.json(makeSession('luke')));
			case 'POST /auth/v1/logout':
				requests.push(`logout ${token}`);
				return answer(delay.logout, new Response(null, { status: 204 }));
			case 'GET /auth/v1/user':
				requests.push(`GET user ${token}`);
				return answer(
					delay.lookup,
					deleted.has(id) ? authError(403, 'user_not_found') : Response.json(makeUser(id)),
				);
			case 'PUT /auth/v1/user': {
				const { data } = JSON.parse(String(init?.body)) as { data: Metadata };
				requests.push(`PUT user ${token} ${JSON.stringify(data)}`);
				return answer(delay.save, Response.json(makeUser(id, data)));
			}
			case 'POST /functions/v1/delete-account':
				requests.push(`delete ${token}`);
				deleted.add(id);
				throw new TypeError('Network request failed');
			default:
				throw new Error(`unexpected request: ${init?.method} ${url}`);
		}
	});
});

afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllEnvs();
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

describe('signing out while the Apple name is being saved (#627)', () => {
	/** Both ways a save starts: at launch, and right after the first Apple sign-in. */
	const starts: [string, () => Promise<App>][] = [
		[
			'at launch',
			async () => {
				lukeHasAnUnsavedName();
				return launch();
			},
		],
		[
			'after the first Apple sign-in',
			async () => {
				const app = await launch();
				await appleSignIn(app, 'luke', { givenName: 'Luke', familyName: 'Skywalker' });
				return app;
			},
		],
	];

	it.each(starts)('A. a save stalled %s does not sign Luke back in', async (_name, start) => {
		delay.save = STALL_MS;
		const app = await start();
		expect(saves()).toEqual([LUKES_SAVE]);
		await signOutGivesUp(app);
		await vi.advanceTimersByTimeAsync(60_000);
		expect(stored()).toBeNull();
		expect(app.ui.user).toBeNull();
		expect(app.events).not.toContain('USER_UPDATED:luke');
		expect(mocks.store.get(PENDING)).toBe(LUKE_PENDING);
	});

	it.each(starts)('B. a save stalled %s does not replace Leia’s session', async (_name, start) => {
		delay.save = STALL_MS;
		const app = await start();
		expect(saves()).toEqual([LUKES_SAVE]);
		await signOutGivesUp(app);
		await leiaSignsIn(app);
		await vi.advanceTimersByTimeAsync(60_000);
		expect(stored()).toBe('leia');
		expect(app.ui.user).toBe('leia');
		expect(app.events).not.toContain('USER_UPDATED:luke');
		expect(mocks.store.get(PENDING)).toBe(LUKE_PENDING);
	});

	it.each(starts)(
		'C. a lookup stalled %s does not save Luke’s name to Leia’s account',
		async (_name, start) => {
			delay.lookup = STALL_MS;
			const app = await start();
			expect(requests).toEqual(['GET user access-luke']);
			await signOutGivesUp(app);
			await leiaSignsIn(app);
			await vi.advanceTimersByTimeAsync(60_000);
			expect(saves()).toEqual([]);
			expect(stored()).toBe('leia');
			expect(mocks.store.get(PENDING)).toBe(LUKE_PENDING);
		},
	);

	// auth-js holds back a finished lookup until everything queued on its lock has settled. Here that
	// is the launch auto-refresh (due under 120s of token life), which outlives the sign-out.
	it('D. a lookup held behind a stuck refresh does not save Luke’s name to Leia’s account', async () => {
		delay = { lookup: 500, save: 0, refresh: STALL_MS, logout: 0 };
		lukeHasAnUnsavedName(100);
		const app = await launch();
		await vi.advanceTimersByTimeAsync(1_000);
		expect(requests).toEqual(['GET user access-luke', 'refresh {"refresh_token":"refresh-luke"}']);
		await signOutGivesUp(app);
		await leiaSignsIn(app);
		await vi.advanceTimersByTimeAsync(60_000);
		expect(saves()).toEqual([]);
		expect(stored()).toBe('leia');
		expect(app.events).not.toContain('USER_UPDATED:leia');
		expect(mocks.store.get(PENDING)).toBe(LUKE_PENDING);
	});

	// Storage takes 7ms per call, so the save's write and the sign-out's clear overlap.
	it.each(
		(['lookup', 'save'] as const).flatMap((call) =>
			Array.from({ length: 16 }, (_, i) => [call, 3_940 + i * 8] as const),
		),
	)('a %s answered at %ims, near the deadline, leaves no session', async (call, ms) => {
		mocks.storageMs = 7;
		delay[call] = ms;
		delay.logout = STALL_MS;
		lukeHasAnUnsavedName();
		const app = await launch();
		const result = watch(app.account.signOut());
		await vi.advanceTimersByTimeAsync(LIMIT_MS);
		expect(result.done).toBe(true);
		expect(stored()).toBeNull();
		await leiaSignsIn(app);
		await vi.advanceTimersByTimeAsync(60_000);
		expect(stored()).toBe('leia');
		expect(app.ui.user).toBe('leia');
		expect(saves().filter((r) => r.includes('access-leia'))).toEqual([]);
	});
});

describe('the pending name still follows its owner (#536)', () => {
	it('on a fast network it is saved, then removed', async () => {
		lukeHasAnUnsavedName();
		const app = await launch();
		await vi.advanceTimersByTimeAsync(50);
		expect(saves()).toEqual([LUKES_SAVE]);
		expect(app.events).toContain('USER_UPDATED:luke');
		expect(JSON.parse(mocks.store.get(KEY) ?? '').user.user_metadata.full_name).toBe(
			'Luke Skywalker',
		);
		expect(mocks.store.has(PENDING)).toBe(false);
		expect(app.ui.user).toBe('luke');
	});

	it('after a cancelled save, skips Leia and is saved when Luke signs in again', async () => {
		delay.save = STALL_MS;
		lukeHasAnUnsavedName();
		const app = await launch();
		await signOutGivesUp(app);
		await vi.advanceTimersByTimeAsync(STALL_MS);
		delay.save = 0;
		requests = [];

		expect((await appleSignIn(app, 'leia')).done).toBe(true);
		expect(stored()).toBe('leia');
		expect(saves()).toEqual([]);
		expect(mocks.store.get(PENDING)).toBe(LUKE_PENDING);

		watch(app.account.signOut());
		await vi.advanceTimersByTimeAsync(50);
		expect(stored()).toBeNull();
		expect((await appleSignIn(app, 'luke')).done).toBe(true);
		expect(saves()).toEqual([LUKES_SAVE]);
		expect(mocks.store.has(PENDING)).toBe(false);
	});
});

describe('account deletion still reads /auth/v1/user', () => {
	it.each([
		['the account is gone', true],
		['the account is still there', false],
	])('after a lost delete response, isAccountGone reports that %s', async (_name, gone) => {
		mocks.store.set(KEY, JSON.stringify(makeSession('luke')));
		const app = await launch();
		const result = watch(app.account.deleteAccount());
		await vi.advanceTimersByTimeAsync(50);
		expect(result).toEqual({ done: true }); // rejected
		expect(requests).toContain('delete access-luke');
		if (!gone) deleted.clear();

		const check = watch(app.account.isAccountGone());
		await vi.advanceTimersByTimeAsync(50);
		expect(check).toEqual({ done: true, value: gone });
		expect(requests.at(-1)).toBe('GET user access-luke');

		const out = watch(app.account.signOutAfterAccountDeletion());
		await vi.advanceTimersByTimeAsync(LIMIT_MS);
		expect(out.done).toBe(true);
		expect(stored()).toBeNull();
	});

	it('works for the next user after a sign-out that gave up', async () => {
		delay.save = STALL_MS;
		lukeHasAnUnsavedName();
		const app = await launch();
		await signOutGivesUp(app);
		await leiaSignsIn(app);
		// The fake refresh answers with Luke, so only the lookup is under test here.
		deleted.add('leia');
		const { error } = await app.supabase.auth.getUser('access-leia');
		expect(error?.code).toBe('user_not_found');
	});
});

describe('which requests a sign-out that gave up refuses', () => {
	const BASE = 'http://127.0.0.1:9/auth/v1';

	async function whileClosed(url: string) {
		const network = vi.fn(async () => Response.json({}));
		vi.stubGlobal('fetch', network);
		const { authFetch, closeAuthRequests } = await import('./auth-fetch');
		closeAuthRequests();
		await authFetch(url, { method: 'POST' }).catch(() => {});
		return network.mock.calls.length === 0;
	}

	it.each([`${BASE}/user`, `${BASE}/user?redirect_to=x`])('refuses %s', async (url) => {
		expect(await whileClosed(url)).toBe(true);
	});

	it.each([
		`${BASE}/token?grant_type=id_token`,
		`${BASE}/token?grant_type=password`,
		`${BASE}/user/identities/authorize?provider=google`,
		`${BASE}/user/oauth/grants`,
		'http://127.0.0.1:9/rest/v1/user_books?select=*',
	])('lets %s through', async (url) => {
		expect(await whileClosed(url)).toBe(false);
	});
});
