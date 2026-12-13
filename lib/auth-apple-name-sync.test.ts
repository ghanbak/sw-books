import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
	getItem: vi.fn(),
	setItem: vi.fn(),
	removeItem: vi.fn(),
	signInWithIdToken: vi.fn(),
	getUser: vi.fn(),
	getSession: vi.fn(),
	updateUser: vi.fn(),
	signInAsync: vi.fn(),
}));

vi.mock('@react-native-async-storage/async-storage', () => ({
	default: {
		getItem: mocks.getItem,
		setItem: mocks.setItem,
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
	supabase: {
		auth: {
			signInWithIdToken: mocks.signInWithIdToken,
			getUser: mocks.getUser,
			getSession: mocks.getSession,
			updateUser: mocks.updateUser,
		},
	},
}));

import { signInWithApple } from './auth';

const appleUser = (sub: string, fullName?: string) => ({
	user_metadata: fullName ? { full_name: fullName } : {},
	identities: [{ provider: 'apple', id: `${sub}-row`, identity_data: { sub } }],
});
const signedInAs = (user: object) => {
	const signedIn = { id: 'user-id', ...user };
	mocks.getUser.mockResolvedValue({ data: { user: signedIn } });
	mocks.getSession.mockResolvedValue({ data: { session: { user: signedIn } } });
};
const LUKE_PENDING = JSON.stringify({ appleUserId: 'apple-luke', name: 'Luke Skywalker' });

beforeEach(() => {
	vi.clearAllMocks();
	mocks.signInAsync.mockResolvedValue({
		user: 'apple-luke',
		identityToken: 'apple-token',
		fullName: { givenName: 'Luke', familyName: 'Skywalker' },
	});
	mocks.setItem.mockResolvedValue(undefined);
	mocks.removeItem.mockResolvedValue(undefined);
	mocks.getItem.mockResolvedValue(LUKE_PENDING);
	mocks.signInWithIdToken.mockResolvedValue({ error: null });
	signedInAs(appleUser('apple-luke'));
	mocks.updateUser.mockResolvedValue({ error: null });
});

describe('signInWithApple post-sign-in name sync', () => {
	it('resolves and keeps the pending name when AsyncStorage.getItem throws', async () => {
		mocks.getItem.mockRejectedValue(new Error('storage unavailable'));
		await expect(signInWithApple()).resolves.toBeUndefined();
		expect(mocks.signInWithIdToken).toHaveBeenCalledTimes(1);
		expect(mocks.removeItem).not.toHaveBeenCalled();
	});

	it('resolves and keeps the pending name when getUser throws', async () => {
		mocks.getUser.mockRejectedValue(new Error('offline'));
		await expect(signInWithApple()).resolves.toBeUndefined();
		expect(mocks.removeItem).not.toHaveBeenCalled();
	});

	it('still throws when signInWithIdToken returns an error', async () => {
		const error = new Error('invalid token');
		mocks.signInWithIdToken.mockResolvedValue({ error });
		await expect(signInWithApple()).rejects.toBe(error);
		expect(mocks.getItem).not.toHaveBeenCalled();
	});

	it('flushes the pending name on the happy path', async () => {
		await expect(signInWithApple()).resolves.toBeUndefined();
		expect(mocks.setItem).toHaveBeenCalledWith('pendingAppleName', LUKE_PENDING);
		expect(mocks.updateUser).toHaveBeenCalledWith({ data: { full_name: 'Luke Skywalker' } });
		expect(mocks.removeItem).toHaveBeenCalledWith('pendingAppleName');
	});
});

describe('pending Apple name ownership (#536)', () => {
	beforeEach(() => {
		// A returning Apple user: Apple sends no name.
		mocks.signInAsync.mockResolvedValue({
			user: 'apple-ben',
			identityToken: 'apple-token',
			fullName: null,
		});
	});

	it.each([
		['with no name', appleUser('apple-ben')],
		['with a name already', appleUser('apple-ben', 'Ben Solo')],
		['on Google', { user_metadata: {}, identities: [{ provider: 'google', id: 'apple-luke' }] }],
		['with no identities in the result', { user_metadata: {} }],
		['with null identities', { user_metadata: {}, identities: null }],
	])('never saves or removes it for another account %s', async (_label, user) => {
		signedInAs(user);
		await signInWithApple();
		expect(mocks.getUser).toHaveBeenCalledTimes(1);
		expect(mocks.updateUser).not.toHaveBeenCalled();
		expect(mocks.removeItem).not.toHaveBeenCalled();
		expect(mocks.setItem).not.toHaveBeenCalled();
	});

	it('removes it without saving when the owner already has a name', async () => {
		signedInAs(appleUser('apple-luke', 'Luke S'));
		await signInWithApple();
		expect(mocks.updateUser).not.toHaveBeenCalled();
		expect(mocks.removeItem).toHaveBeenCalledWith('pendingAppleName');
	});

	it('keeps it when saving fails for the owner', async () => {
		signedInAs(appleUser('apple-luke'));
		mocks.updateUser.mockResolvedValue({ error: new Error('offline') });
		await signInWithApple();
		expect(mocks.updateUser).toHaveBeenCalledTimes(1);
		expect(mocks.removeItem).not.toHaveBeenCalled();
	});

	it.each([
		['a bare name from an older version', 'Luke Skywalker'],
		['an empty string', ''],
		['broken JSON', '{"appleUserId":'],
		['JSON null', 'null'],
		['a JSON number', '42'],
		['a JSON string', '"Luke"'],
		['no owner', '{"name":"Luke"}'],
		['an empty owner', '{"appleUserId":"","name":"Luke"}'],
		['a non-string owner', '{"appleUserId":1,"name":"Luke"}'],
		['a non-string name', '{"appleUserId":"apple-luke","name":{}}'],
		['no name', '{"appleUserId":"apple-luke"}'],
	])('removes %s, never saves it', async (_label, raw) => {
		signedInAs(appleUser('apple-luke'));
		mocks.getItem.mockResolvedValue(raw);
		await signInWithApple();
		expect(mocks.updateUser).not.toHaveBeenCalled();
		expect(mocks.removeItem).toHaveBeenCalledWith('pendingAppleName');
	});
});
