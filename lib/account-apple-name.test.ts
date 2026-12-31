import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { AuthRetryableFetchError } from '@supabase/supabase-js';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
	storage: new Map<string, string>(),
	removeItem: vi.fn(),
	signInAsync: vi.fn(),
	endGoogleSession: vi.fn(),
	clearAll: vi.fn(),
	invoke: vi.fn(),
	auth: {
		signInWithIdToken: vi.fn(),
		getUser: vi.fn(),
		updateUser: vi.fn(),
		signOut: vi.fn(),
		getSession: vi.fn(),
		refreshSession: vi.fn(),
		_removeSession: vi.fn(),
	},
}));

vi.mock('@react-native-async-storage/async-storage', () => ({
	default: {
		getItem: async (key: string) => mocks.storage.get(key) ?? null,
		setItem: async (key: string, value: string) => void mocks.storage.set(key, value),
		removeItem: mocks.removeItem,
	},
}));
vi.mock('@react-native-google-signin/google-signin', () => ({ GoogleSignin: {} }));
vi.mock('expo-apple-authentication', () => ({
	AppleAuthenticationScope: { FULL_NAME: 0, EMAIL: 1 },
	signInAsync: mocks.signInAsync,
}));
vi.mock('expo-crypto', () => ({
	CryptoDigestAlgorithm: { SHA256: 'SHA-256' },
	randomUUID: () => 'raw-nonce',
	digestStringAsync: async () => 'hashed-nonce',
}));
vi.mock('./supabase', () => ({
	supabase: { auth: mocks.auth, functions: { invoke: mocks.invoke } },
}));
vi.mock('./shelf-queue', () => ({ shelfQueue: { clearAll: mocks.clearAll } }));
vi.mock('./google-session', () => ({ endGoogleSession: mocks.endGoogleSession }));

import { deleteAccount, isAccountGone, signOut, signOutAfterAccountDeletion } from './account';
import { signInWithApple } from './auth';
import { runDeleteAccountFlow } from './delete-account-flow';

const KEY = 'pendingAppleName';
const PENDING = JSON.stringify({ appleUserId: 'apple-alice', name: 'Alice A' });
const offline = () => new AuthRetryableFetchError('Network request failed', 0);

function signInAs(sub: string, givenName?: string) {
	mocks.signInAsync.mockResolvedValue({
		user: sub,
		identityToken: 'apple-token',
		fullName: givenName ? { givenName, familyName: 'A' } : null,
	});
	const user = {
		id: `user-${sub}`,
		user_metadata: {},
		identities: [{ provider: 'apple', identity_data: { sub } }],
	};
	mocks.auth.getUser.mockResolvedValue({ data: { user }, error: null });
	mocks.auth.getSession.mockResolvedValue({ data: { session: { access_token: 'old', user } } });
	return signInWithApple();
}

beforeEach(() => {
	vi.resetAllMocks();
	mocks.storage.clear();
	mocks.removeItem.mockImplementation(async (key: string) => void mocks.storage.delete(key));
	mocks.auth.signInWithIdToken.mockResolvedValue({ error: null });
	mocks.auth.updateUser.mockResolvedValue({ error: null });
	mocks.auth.signOut.mockResolvedValue({ error: null });
	mocks.auth.getSession.mockResolvedValue({ data: { session: { access_token: 'old' } } });
	mocks.auth.refreshSession.mockResolvedValue({
		data: { session: { access_token: 'fresh' } },
		error: null,
	});
	mocks.invoke.mockResolvedValue({ data: { ok: true, appleRevoked: true }, error: null });
});

describe('pending Apple name across ordinary sign-out (#536)', () => {
	it.each([
		['online', () => mocks.auth.signOut.mockResolvedValue({ error: null })],
		[
			'offline, local scope succeeds',
			() =>
				mocks.auth.signOut.mockImplementation(async (opts?: { scope?: string }) => ({
					error: opts?.scope === 'local' ? null : offline(),
				})),
		],
		[
			'offline, stored session removed directly',
			() => mocks.auth.signOut.mockResolvedValue({ error: offline() }),
		],
	])("%s: skips the next account, then saves on the owner's return", async (_label, arrange) => {
		mocks.auth.updateUser.mockResolvedValueOnce({ error: offline() });
		await signInAs('apple-alice', 'Alice');
		expect(mocks.storage.get(KEY)).toBe(PENDING);
		mocks.auth.updateUser.mockClear();

		arrange();
		expect(await signOut()).toEqual({ error: null });
		expect(mocks.storage.get(KEY)).toBe(PENDING);

		await signInAs('apple-bob');
		expect(mocks.auth.updateUser).not.toHaveBeenCalled();
		expect(await signOut()).toEqual({ error: null });

		await signInAs('apple-alice');
		expect(mocks.auth.updateUser).toHaveBeenCalledTimes(1);
		expect(mocks.auth.updateUser).toHaveBeenCalledWith({ data: { full_name: 'Alice A' } });
		expect(mocks.storage.has(KEY)).toBe(false);
	});
});

describe('account deletion removes the pending Apple name (#536)', () => {
	beforeEach(() => {
		mocks.storage.set(KEY, PENDING);
	});

	const flow = () =>
		runDeleteAccountFlow({
			confirm: async () => true,
			isAppleUser: false,
			reauthenticateWithApple: async () => undefined,
			deleteAccount,
			isAccountGone,
			signOutLocally: signOutAfterAccountDeletion,
		});
	const loseResponse = (code: string) => {
		mocks.invoke.mockResolvedValue({ data: null, error: new Error('lost') });
		mocks.auth.getUser.mockResolvedValue({
			data: { user: null },
			error: { __isAuthError: true, name: 'AuthApiError', status: 403, code },
		});
	};

	it('after deleteAccount', async () => {
		expect(await deleteAccount()).toEqual({ appleRevoked: true });
		expect(mocks.storage.has(KEY)).toBe(false);
	});

	it('after a lost response when the account is gone', async () => {
		loseResponse('user_not_found');
		expect(await flow()).toEqual({ status: 'deleted' });
		expect(mocks.storage.has(KEY)).toBe(false);
	});

	it('even when the local sign-out fails', async () => {
		mocks.clearAll.mockRejectedValue(new Error('queue locked'));
		expect(await flow()).toEqual({ status: 'deleted' });
		expect(mocks.storage.has(KEY)).toBe(false);
	});

	it('keeps it when the account was not deleted', async () => {
		loseResponse('bad_jwt');
		expect((await flow()).status).toBe('failed');
		expect(mocks.storage.get(KEY)).toBe(PENDING);
	});

	it.each([
		['success', () => {}],
		['lost response', () => loseResponse('user_not_found')],
	])('a storage failure still signs out and reports deleted (%s)', async (_label, arrange) => {
		arrange();
		mocks.removeItem.mockRejectedValue(new Error('disk full'));
		expect(await flow()).toEqual({ status: 'deleted' });
		expect(mocks.removeItem).toHaveBeenCalledWith(KEY);
		expect(mocks.endGoogleSession).toHaveBeenCalledWith({ revoke: true });
		expect(mocks.auth.signOut).toHaveBeenLastCalledWith({ scope: 'local' });
	});
});

describe('pending Apple name wiring', () => {
	it('signOutAfterAccountDeletion clears it before anything that can fail', () => {
		const account = readFileSync(resolve(__dirname, 'account.ts'), 'utf8');
		expect(account).toMatch(
			/export async function signOutAfterAccountDeletion\(\)[^{]*\{\s*await clearPendingAppleName\(\s*\)/,
		);
	});
});
