import AsyncStorage from '@react-native-async-storage/async-storage';

// Apple only returns fullName on the very first sign-in for a given Apple ID + app.
// We persist it locally before the Supabase round-trip so a crash or network failure
// between Supabase auth and the metadata write doesn't lose the name forever. It is stored
// with its owner's Apple user ID so it can never be saved to another account.
const PENDING_APPLE_NAME_KEY = 'pendingAppleName';

export type PendingAppleName = {
	/** `credential.user`: Apple's stable user ID, the `sub` `findAppleSubject` returns. */
	appleUserId: string;
	name: string;
};

export async function savePendingAppleName(pending: PendingAppleName): Promise<void> {
	await AsyncStorage.setItem(PENDING_APPLE_NAME_KEY, JSON.stringify(pending));
}

/** The pending name, if any. A value with no owner (older app versions) or malformed is removed. */
export async function readPendingAppleName(): Promise<PendingAppleName | null> {
	const raw = await AsyncStorage.getItem(PENDING_APPLE_NAME_KEY);
	if (raw === null) return null;
	const pending = parsePendingAppleName(raw);
	if (!pending) await clearPendingAppleName();
	return pending;
}

export async function clearPendingAppleName(): Promise<void> {
	await AsyncStorage.removeItem(PENDING_APPLE_NAME_KEY);
}

function parsePendingAppleName(raw: string): PendingAppleName | null {
	try {
		const { appleUserId, name } = JSON.parse(raw) as Record<string, unknown>;
		if (typeof appleUserId !== 'string' || !appleUserId) return null;
		if (typeof name !== 'string' || !name) return null;
		return { appleUserId, name };
	} catch {
		return null;
	}
}
