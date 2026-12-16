import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import {
	AuthApiError,
	AuthRetryableFetchError,
	AuthSessionMissingError,
	AuthUnknownError,
} from '@supabase/supabase-js';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
	signOut: vi.fn(),
	getSession: vi.fn(),
	refreshSession: vi.fn(),
	invoke: vi.fn(),
	clearAll: vi.fn(),
	google: {
		signOut: vi.fn(),
		revokeAccess: vi.fn(),
		hasPreviousSignIn: vi.fn(),
	},
}));

vi.mock('@react-native-async-storage/async-storage', () => ({
	default: { removeItem: vi.fn(async () => {}) },
}));
vi.mock('@react-native-google-signin/google-signin', () => ({ GoogleSignin: mocks.google }));
vi.mock('./supabase', () => ({
	supabase: {
		auth: {
			signOut: mocks.signOut,
			getSession: mocks.getSession,
			refreshSession: mocks.refreshSession,
		},
		functions: { invoke: mocks.invoke },
	},
}));
vi.mock('./shelf-queue', () => ({ shelfQueue: { clearAll: mocks.clearAll } }));
vi.mock('./auth', () => ({ requestAppleCredential: vi.fn() }));

import { DELETE_ACCOUNT_ERROR_MESSAGES, deleteAccount } from './account';

const { unauthorized, unknown } = DELETE_ACCOUNT_ERROR_MESSAGES;

// supabase-js resolves auth failures as values.
const refreshFailsWith = (error: unknown) =>
	mocks.refreshSession.mockResolvedValue({ data: { user: null, session: null }, error });

beforeEach(() => {
	vi.clearAllMocks();
	mocks.clearAll.mockResolvedValue(undefined);
	mocks.signOut.mockResolvedValue({ error: null });
	mocks.getSession.mockResolvedValue({ data: { session: { access_token: 'old' } } });
	mocks.refreshSession.mockResolvedValue({
		data: { session: { access_token: 'fresh' } },
		error: null,
	});
	mocks.invoke.mockResolvedValue({ data: { ok: true, appleRevoked: false }, error: null });
	mocks.google.hasPreviousSignIn.mockReturnValue(false);
});

describe('deleteAccount: the session refresh fails', () => {
	it.each([
		['offline (status 0)', 0],
		['gateway error (503)', 503],
	])(
		'retryable, %s: asks to check the connection and does not call the function',
		async (_, status) => {
			refreshFailsWith(new AuthRetryableFetchError('Network request failed', status));
			await expect(deleteAccount()).rejects.toThrow(new Error(unknown));
			expect(mocks.invoke).not.toHaveBeenCalled();
			expect(mocks.clearAll).not.toHaveBeenCalled();
			expect(mocks.signOut).not.toHaveBeenCalled();
		},
	);

	// auth-js removes the stored session for every non-retryable AuthError.
	it.each([
		[
			'rejected refresh token',
			new AuthApiError('Invalid Refresh Token', 400, 'refresh_token_not_found'),
		],
		['missing session', new AuthSessionMissingError()],
		['server error (500)', new AuthApiError('Internal error', 500, 'unexpected_failure')],
		['unparseable response', new AuthUnknownError('Unexpected token <', new SyntaxError())],
	])('%s: says the session expired and does not call the function', async (_, error) => {
		refreshFailsWith(error);
		await expect(deleteAccount()).rejects.toThrow(new Error(unauthorized));
		expect(mocks.invoke).not.toHaveBeenCalled();
	});

	it('a thrown (non-auth) error is passed through and does not call the function', async () => {
		const error = new Error('storage unavailable');
		mocks.refreshSession.mockRejectedValue(error);
		await expect(deleteAccount()).rejects.toBe(error);
		expect(mocks.invoke).not.toHaveBeenCalled();
	});

	it('a successful refresh still deletes the account', async () => {
		expect(await deleteAccount()).toEqual({ appleRevoked: false });
		expect(mocks.invoke).toHaveBeenCalledTimes(1);
	});
});

describe('deleteAccount wiring', () => {
	it('classifies the refresh error with the library guard', () => {
		const source = readFileSync(resolve(__dirname, 'account.ts'), 'utf8');
		expect(source).toMatch(/isAuthRetryableFetchError\(\s*refreshError\s*,?\s*\)/);
	});

	it('the two messages differ', () => {
		expect(unknown).not.toBe(unauthorized);
	});
});
