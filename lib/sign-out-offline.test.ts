import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// The app's real account.ts, supabase.ts and shelf queue, with the installed auth-js.
const KEY = 'sb-127-auth-token';
const QUEUE = 'shelfQueue:v1:';
/** "A few seconds", plus the bounded Google call. */
const LIMIT_MS = 5_000;

const mocks = vi.hoisted(() => ({
	store: new Map<string, string>(),
	storageMs: 0,
	google: { hasPreviousSignIn: vi.fn(), signOut: vi.fn(), revokeAccess: vi.fn() },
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
vi.mock('@react-native-google-signin/google-signin', () => ({ GoogleSignin: mocks.google }));
vi.mock('./auth', () => ({ requestAppleCredential: vi.fn() }));

const makeSession = (id: string, expiresIn = 3600) => ({
	access_token: `access-${id}`,
	refresh_token: `refresh-${id}`,
	token_type: 'bearer',
	expires_in: expiresIn,
	expires_at: Math.floor(Date.now() / 1000) + expiresIn,
	user: { id, user_metadata: {}, identities: [] },
});

type Reply = () => Promise<Response>;
const offline: Reply = async () => {
	throw new TypeError('Network request failed');
};
const hang: Reply = () => new Promise<never>(() => {});
const delayed = (ms: number, reply: () => Response): Reply => {
	return () => new Promise((done) => setTimeout(() => done(reply()), ms));
};
const ok = (body: unknown) => () => Response.json(body);
const loggedOut = () => new Response(null, { status: 204 });
const revoked = () =>
	Response.json(
		{ code: 'refresh_token_not_found', message: 'Invalid Refresh Token' },
		{ status: 400, headers: { 'X-Supabase-Api-Version': '2024-01-01' } },
	);

let net: { refresh: Reply; logout: Reply };
let requests: string[];
const logouts = () => requests.filter((r) => r.startsWith('logout'));

const signedInUser = () => JSON.parse(mocks.store.get(KEY) ?? 'null')?.user?.id ?? null;

function watch<T>(promise: Promise<T>) {
	const state: { done: boolean; value?: T } = { done: false };
	promise.then(
		(value) => Object.assign(state, { done: true, value }),
		() => Object.assign(state, { done: true }),
	);
	return state;
}

/** Launches the app with Luke's stored session. */
async function launch(expiresIn = -3600) {
	mocks.store.set(KEY, JSON.stringify(makeSession('luke', expiresIn)));
	mocks.store.set(`${QUEUE}luke`, '[]');
	const { supabase } = await import('./supabase');
	const account = await import('./account');
	const events: string[] = [];
	supabase.auth.onAuthStateChange((event) => void events.push(event));
	return { supabase, account, events };
}

/** The next person signs in online, and queues a shelf write. */
async function leiaSignsIn(app: Awaited<ReturnType<typeof launch>>) {
	const result = watch(
		app.supabase.auth.signInWithIdToken({ provider: 'google', token: 'google-token' }),
	);
	await vi.advanceTimersByTimeAsync(50);
	expect(result.done).toBe(true);
	expect(signedInUser()).toBe('leia');
	mocks.store.set(`${QUEUE}leia`, '["op"]');
	app.events.length = 0;
}

function expectLeiaUntouched(app: Awaited<ReturnType<typeof launch>>) {
	expect(signedInUser()).toBe('leia');
	expect(mocks.store.get(`${QUEUE}leia`)).toBe('["op"]');
	expect(app.events).not.toContain('SIGNED_OUT');
	expect(requests.filter((r) => r.includes('access-leia'))).toEqual([]);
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
	mocks.google.hasPreviousSignIn.mockReturnValue(true);
	mocks.google.signOut.mockResolvedValue(null);
	mocks.google.revokeAccess.mockResolvedValue(null);
	net = { refresh: offline, logout: offline };
	requests = [];
	vi.stubGlobal('fetch', async (input: unknown, init?: RequestInit) => {
		const url = String(input);
		if (url.includes('grant_type=id_token')) return Response.json(makeSession('leia'));
		if (url.includes('grant_type=refresh_token')) {
			requests.push(`refresh ${init?.body}`);
			return net.refresh();
		}
		if (url.includes('/rest/v1/rpc/add_owned_books')) {
			requests.push(`rpc ${new Headers(init?.headers).get('Authorization')} ${init?.body}`);
			// Answers every call, so only the token decides whose shelf it hits.
			return Response.json([]);
		}
		if (url.includes('/logout')) {
			const scope = new URL(url).searchParams.get('scope');
			requests.push(`logout ${scope} ${new Headers(init?.headers).get('Authorization')}`);
			return net.logout();
		}
		throw new Error(`unexpected request: ${url}`);
	});
});

afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllEnvs();
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

const networks: [string, Reply][] = [
	['fetch fails', offline],
	['fetch hangs', hang],
];
/** How long after launch the user signs out: during the launch refresh, and once it gave up. */
const moments = [0, 5_000, 27_000];
const cases = networks.flatMap(([name, reply]) => moments.map((ms) => [name, ms, reply] as const));

describe('sign-out with an expired session', () => {
	it.each(cases)('%s, %ims after launch: settles and clears', async (_name, ms, reply) => {
		net = { refresh: reply, logout: reply };
		const { account, events } = await launch();
		await vi.advanceTimersByTimeAsync(ms);
		const result = watch(account.signOut());
		await vi.advanceTimersByTimeAsync(LIMIT_MS);
		expect(result).toEqual({ done: true, value: { error: null } });
		expect(signedInUser()).toBeNull();
		expect(events.filter((e) => e === 'SIGNED_OUT')).toHaveLength(1);
		expect(mocks.store.has(`${QUEUE}luke`)).toBe(false);
		expect(mocks.google.signOut).toHaveBeenCalled();

		await vi.advanceTimersByTimeAsync(120_000);
		expect(signedInUser()).toBeNull();
		expect(events).not.toContain('TOKEN_REFRESHED');
	});

	it.each(
		cases.flatMap(([name, ms, reply]) =>
			(['signOutLocally', 'signOutAfterAccountDeletion'] as const).map(
				(fn) => [fn, name, ms, reply] as const,
			),
		),
	)('%s, %s, %ims after launch: settles and clears', async (fn, _name, ms, reply) => {
		net = { refresh: reply, logout: reply };
		const { account, events } = await launch();
		mocks.store.set('pendingAppleName', 'x');
		await vi.advanceTimersByTimeAsync(ms);
		const result = watch(account[fn]());
		await vi.advanceTimersByTimeAsync(LIMIT_MS);
		expect(result.done).toBe(true);
		expect(signedInUser()).toBeNull();
		expect(events).toContain('SIGNED_OUT');
		expect(mocks.store.has(`${QUEUE}luke`)).toBe(false);
		const deleted = fn === 'signOutAfterAccountDeletion';
		expect(mocks.google.revokeAccess).toHaveBeenCalledTimes(deleted ? 1 : 0);
		if (!deleted) expect(mocks.google.signOut).toHaveBeenCalledTimes(1);
	});

	it('two taps share one sign-out', async () => {
		const { account, events } = await launch();
		const first = watch(account.signOut());
		await vi.advanceTimersByTimeAsync(2_000);
		const second = watch(account.signOut());
		await vi.advanceTimersByTimeAsync(LIMIT_MS - 2_000);
		expect([first.done, second.done]).toEqual([true, true]);
		await vi.advanceTimersByTimeAsync(60_000);
		expect(events.filter((e) => e === 'SIGNED_OUT')).toHaveLength(1);
	});
});

describe('online sign-out', () => {
	it.each([0, 3_500])('a %ims answer still revokes globally, once', async (ms) => {
		net.logout = delayed(ms, loggedOut);
		const { account, events } = await launch(3600);
		await vi.advanceTimersByTimeAsync(0);
		const result = watch(account.signOut());
		if (ms) {
			await vi.advanceTimersByTimeAsync(ms - 1);
			expect(signedInUser()).toBe('luke'); // still waiting for the server
			await vi.advanceTimersByTimeAsync(1);
		}
		await vi.advanceTimersByTimeAsync(0);
		expect(result).toEqual({ done: true, value: { error: null } });
		expect(requests).toEqual(['logout global Bearer access-luke']);
		expect(events.filter((e) => e === 'SIGNED_OUT')).toHaveLength(1);
		expect(mocks.google.signOut).toHaveBeenCalledTimes(1);
	});

	it('waits for a slow launch refresh, then revokes with the fresh token', async () => {
		net = { refresh: delayed(2_000, ok(makeSession('fresh'))), logout: async () => loggedOut() };
		const { account } = await launch();
		const result = watch(account.signOut());
		await vi.advanceTimersByTimeAsync(2_500);
		expect(result).toEqual({ done: true, value: { error: null } });
		expect(logouts()).toEqual(['logout global Bearer access-fresh']);
	});

	it('an error answer falls back to the local scope', async () => {
		net.logout = async () => Response.json({ message: 'boom' }, { status: 500 });
		const { account } = await launch(3600);
		await vi.advanceTimersByTimeAsync(0);
		const result = watch(account.signOut());
		await vi.advanceTimersByTimeAsync(0);
		expect(result).toEqual({ done: true, value: { error: null } });
		expect(logouts().map((r) => r.split(' ')[1])).toEqual(['global', 'local']);
		expect(signedInUser()).toBeNull();
	});
});

describe('answers that arrive after sign-out gave up', () => {
	const late: [string, number, () => typeof net][] = [
		['a late revoke', 3600, () => ({ refresh: offline, logout: delayed(9_000, loggedOut) })],
		[
			'a late refresh',
			-3600,
			() => ({ refresh: delayed(9_000, ok(makeSession('luke'))), logout: async () => loggedOut() }),
		],
		[
			'a late rejected refresh',
			-3600,
			() => ({ refresh: delayed(9_000, revoked), logout: offline }),
		],
		['a refresh still retrying', -3600, () => ({ refresh: offline, logout: offline })],
	];

	it.each(late)('%s leaves the next user signed in', async (_name, expiresIn, answers) => {
		net = answers();
		const app = await launch(expiresIn);
		await vi.advanceTimersByTimeAsync(0);
		const result = watch(app.account.signOut());
		await vi.advanceTimersByTimeAsync(LIMIT_MS);
		expect(result.done).toBe(true);
		net = {
			refresh: async () => Response.json(makeSession('luke')),
			logout: async () => loggedOut(),
		};
		await leiaSignsIn(app);
		await vi.advanceTimersByTimeAsync(180_000);
		expectLeiaUntouched(app);
		expect(app.events).not.toContain('TOKEN_REFRESHED');
		const session = watch(app.supabase.auth.getSession());
		await vi.advanceTimersByTimeAsync(0);
		expect(session.value?.data.session?.user.id).toBe('leia');
	});

	it.each(late)('%s does not bring the old session back', async (_name, expiresIn, answers) => {
		net = answers();
		const app = await launch(expiresIn);
		await vi.advanceTimersByTimeAsync(0);
		app.account.signOut();
		await vi.advanceTimersByTimeAsync(LIMIT_MS);
		expect(signedInUser()).toBeNull();
		net.refresh = async () => Response.json(makeSession('luke'));
		await vi.advanceTimersByTimeAsync(180_000);
		expect(signedInUser()).toBeNull();
		expect(app.events).not.toContain('TOKEN_REFRESHED');
	});

	// Storage takes 7ms per call, so the refresh's save and the sign-out's clear overlap.
	it.each(Array.from({ length: 31 }, (_, i) => 3_940 + i * 4))(
		'a refresh answered at %ims, near the deadline, leaves no session',
		async (ms) => {
			mocks.storageMs = 7;
			net = { refresh: delayed(ms, ok(makeSession('luke'))), logout: delayed(3_000, loggedOut) };
			const app = await launch();
			const result = watch(app.account.signOut());
			await vi.advanceTimersByTimeAsync(LIMIT_MS);
			expect(result.done).toBe(true);
			expect(signedInUser()).toBeNull();
			await leiaSignsIn(app);
			await vi.advanceTimersByTimeAsync(60_000);
			expectLeiaUntouched(app);
		},
	);

	it('a failed clear keeps the session refreshable', async () => {
		const app = await launch();
		const auth = app.supabase.auth as unknown as { _removeSession: () => Promise<void> };
		vi.spyOn(auth, '_removeSession').mockRejectedValueOnce(new Error('disk full'));
		const result = watch(app.account.signOut());
		await vi.advanceTimersByTimeAsync(LIMIT_MS);
		expect(result.value?.error?.message).toBe('disk full');
		net.refresh = async () => Response.json(makeSession('luke'));
		await vi.advanceTimersByTimeAsync(60_000);
		expect(app.events).toContain('TOKEN_REFRESHED');
	});
});

describe('an Add still waiting at sign-out (#577)', () => {
	const online = () => ({
		refresh: async () => Response.json(makeSession('luke')),
		logout: async () => loggedOut(),
	});
	const rpcs = () => requests.filter((r) => r.startsWith('rpc'));

	/** Luke's Add through the provider's own adder and rpc (`lib/hooks.tsx`). */
	async function lukeTapsAdd() {
		const { createOwnedAdder, createShelfWriteScope } = await import('./shelf');
		const { addOwnedRpc } = await import('./add-owned-books');
		let shelf = new Map();
		const adder = createOwnedAdder({
			current: () => shelf,
			update: (fn) => {
				shelf = fn(shelf);
			},
			rpc: addOwnedRpc,
			writes: createShelfWriteScope()('luke'),
			isCurrentUser: (id) => signedInUser() === id,
		});
		return watch(adder(['LUKES-BOOK'], 'luke'));
	}

	// Launch expiry, and how long after launch Luke taps Add.
	const adds: [string, number, number, Reply][] = [
		['refresh fails', -3600, 0, offline],
		['refresh hangs', -3600, 0, hang],
		['refresh fails, tapped mid-retry', -3600, 3_000, offline],
		['token valid at launch, expired at the tap', 3600, 3_600_000, offline],
		['token valid at launch, expired at the tap, refresh hangs', 3600, 3_600_000, hang],
	];

	it.each(adds)(
		'%s: never sent with the next user’s token',
		async (_n, expiresIn, tapAt, reply) => {
			vi.spyOn(console, 'warn').mockImplementation(() => {});
			net = { refresh: reply, logout: reply };
			const app = await launch(expiresIn);
			await vi.advanceTimersByTimeAsync(tapAt);
			const add = await lukeTapsAdd();
			await vi.advanceTimersByTimeAsync(10);
			const out = watch(app.account.signOut());
			await vi.advanceTimersByTimeAsync(LIMIT_MS);
			expect(out.done).toBe(true);
			net = online();
			await leiaSignsIn(app);
			await vi.advanceTimersByTimeAsync(60_000);

			expect(rpcs().filter((r) => r.includes('access-leia'))).toEqual([]);
			expectLeiaUntouched(app);
			expect(add.done).toBe(true);
			const { ADD_OFFLINE_CODE } = await import('./shelf');
			expect(add.value).toMatchObject({ ok: false });
			expect(add.value?.ok === false && add.value.error.code).not.toBe(ADD_OFFLINE_CODE);
		},
	);

	it('an Add with a live session is sent with that session’s token', async () => {
		const app = await launch(3600);
		await vi.advanceTimersByTimeAsync(0);
		const add = await lukeTapsAdd();
		await vi.advanceTimersByTimeAsync(0);
		expect(add.value).toEqual({ ok: true, data: { rows: [] } });
		expect(rpcs()).toEqual(['rpc Bearer access-luke {"book_ids":["LUKES-BOOK"]}']);
		expect(app.events).not.toContain('SIGNED_OUT');
	});

	it('sends the token it checked, even when supabase-js reads a newer one', async () => {
		const app = await launch(3600);
		await vi.advanceTimersByTimeAsync(0);
		const auth = app.supabase.auth;
		const read = auth.getSession.bind(auth);
		const getSession = vi.spyOn(auth, 'getSession');
		// The app's own read sees Luke; supabase-js's read for the request comes after the switch.
		getSession.mockImplementationOnce(read);
		getSession.mockResolvedValue({ data: { session: makeSession('leia') as never }, error: null });
		const add = await lukeTapsAdd();
		await vi.advanceTimersByTimeAsync(0);
		expect(add.value?.ok).toBe(true);
		expect(getSession).toHaveBeenCalledTimes(2);
		expect(rpcs()).toEqual(['rpc Bearer access-luke {"book_ids":["LUKES-BOOK"]}']);
	});

	it.each(adds)(
		'%s: a queued Add for Luke never flushes with Leia’s token',
		async (_n, expiresIn, tapAt, reply) => {
			net = { refresh: reply, logout: reply };
			const app = await launch(expiresIn);
			const { shelfQueue } = await import('./shelf-queue');
			await shelfQueue.enqueue('luke', ['LUKES-BOOK']);
			await vi.advanceTimersByTimeAsync(tapAt);
			const flushed = watch(shelfQueue.flush('luke'));
			await vi.advanceTimersByTimeAsync(10);
			const out = watch(app.account.signOut());
			await vi.advanceTimersByTimeAsync(LIMIT_MS);
			expect(out.done).toBe(true);
			net = online();
			await leiaSignsIn(app);
			await vi.advanceTimersByTimeAsync(60_000);

			expect(rpcs().filter((r) => r.includes('access-leia'))).toEqual([]);
			expectLeiaUntouched(app);
			expect(flushed.value?.sent).toBe(0);
		},
	);
});

describe('wiring', () => {
	const read = (file: string) => readFileSync(resolve(__dirname, file), 'utf8');

	it('the client uses authFetch, and every auth-js sign-out is bounded', () => {
		expect(read('supabase.ts')).toMatch(/global:\s*\{\s*fetch:\s*authFetch\s*,?\s*\}/);
		const account = read('account.ts');
		const all = account.match(/supabase\.auth\.signOut\(/g) ?? [];
		const bounded =
			account.match(/boundedSignOut\(\s*\(\)\s*=>\s*supabase\.auth\.signOut\(/g) ?? [];
		expect(all).toHaveLength(2);
		expect(bounded).toHaveLength(2);
		expect(account).toMatch(/withDeadline\(\s*run\(\s*\),\s*SIGN_OUT_DEADLINE_MS\s*,?\s*\)/);
	});

	it('every add_owned_books call goes through addOwnedBooksAs (#577)', () => {
		expect(read('hooks.tsx')).toMatch(/rpc:\s*addOwnedRpc\s*,/);
		expect(read('shelf-queue.ts')).toMatch(/await addOwnedBooksAs\(\s*userId,\s*bookIds\s*\)/);
		expect(read('shelf-queue.ts')).toMatch(/await deps\.addOwnedBooks\(\s*ids,\s*userId\s*\)/);
		expect(read('shelf.ts')).toMatch(/await deps\.rpc\(\s*ids,\s*userId\s*\)/);
		for (const file of ['hooks.tsx', 'shelf-queue.ts', 'shelf.ts']) {
			expect(read(file)).not.toMatch(/\.rpc\(\s*'add_owned_books'/);
		}
	});
});
