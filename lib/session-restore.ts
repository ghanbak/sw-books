import AsyncStorage from '@react-native-async-storage/async-storage';
import {
	type AuthChangeEvent,
	type Session,
	isAuthRetryableFetchError,
} from '@supabase/supabase-js';

/** Launch budget: waiting for `getSession`, then (only if that fails) for the storage read. */
export const GET_SESSION_DEADLINE_MS = 4_000;
export const STORED_READ_DEADLINE_MS = 1_000;
/** How long a screen's read waits for a usable token. Longer than the launch wait, so a
 * refresh that the launch gate accepted is never reported as an error. */
export const REQUEST_SESSION_DEADLINE_MS = 5_000;

export const TIMED_OUT = Symbol('timed out');

/** Settles with `work`, or with `TIMED_OUT` after `ms`. `work` keeps running. */
export async function withDeadline<T>(work: Promise<T>, ms: number): Promise<T | typeof TIMED_OUT> {
	let timer: ReturnType<typeof setTimeout> | undefined;
	const deadline = new Promise<typeof TIMED_OUT>((done) => {
		timer = setTimeout(() => done(TIMED_OUT), ms);
	});
	try {
		return await Promise.race([work, deadline]);
	} finally {
		clearTimeout(timer);
	}
}

/** supabase-js's own default key. Changing it would sign every installed app out. */
export function authStorageKey(supabaseUrl: string): string {
	return `sb-${new URL(supabaseUrl).hostname.split('.')[0]}-auth-token`;
}

const isFilled = (value: unknown): value is string => typeof value === 'string' && value !== '';

/** A stored session that can still be refreshed and names its user; anything else is `null`. */
export function parseStoredSession(raw: string | null): Session | null {
	if (!raw) return null;
	try {
		const stored = JSON.parse(raw) as Partial<Session> | null;
		const usable =
			isFilled(stored?.access_token) &&
			isFilled(stored.refresh_token) &&
			typeof stored.expires_at === 'number' &&
			isFilled(stored.user?.id);
		return usable ? (stored as Session) : null;
	} catch {
		return null;
	}
}

/** Reads the session directly: `getSession` would queue behind the refresh that is stuck. */
export async function readStoredSession(): Promise<Session | null> {
	const key = authStorageKey(process.env.EXPO_PUBLIC_SUPABASE_URL!);
	return parseStoredSession(await AsyncStorage.getItem(key));
}

const restoredSessions = new WeakSet<Session>();

/** Whether the server has not confirmed this session since launch (its token may be expired). */
export function isRestoredSession(session: Session | null): boolean {
	return session !== null && restoredSessions.has(session);
}

/** The stored session, marked as restored. `null` if it is missing, unusable or unreadable in time. */
export async function restoreStoredSession(
	readStored: () => Promise<Session | null>,
): Promise<Session | null> {
	try {
		const stored = await withDeadline(readStored(), STORED_READ_DEADLINE_MS);
		if (stored === TIMED_OUT || !stored) return null;
		restoredSessions.add(stored);
		return stored;
	} catch {
		console.warn('[auth] stored session could not be read');
		return null;
	}
}

/**
 * Orders the launch result against auth events. Events are newer than the launch read, so
 * after one the launch result is dropped. A null INITIAL_SESSION is ignored: auth-js sends it
 * for "couldn't refresh" too, and announces every real session removal with SIGNED_OUT.
 */
export function createSessionGate(setSession: (session: Session | null) => void) {
	let superseded = false;
	let stopped = false;
	return {
		onEvent(event: AuthChangeEvent, session: Session | null) {
			if (stopped || (event === 'INITIAL_SESSION' && !session)) return;
			superseded = true;
			setSession(session);
		},
		onInitial(session: Session | null) {
			if (!stopped && !superseded) setSession(session);
		},
		stop() {
			stopped = true;
		},
	};
}

export type RequestSession = 'ready' | 'unavailable' | 'timeout';

/**
 * Whether supabase-js can attach the user's token now. Without this check a request waits for
 * the whole refresh retry loop (about 25s each), then goes out with the anon key, for which
 * RLS returns an empty shelf with no error.
 */
export async function requestSession(
	getSession: () => Promise<{ error: unknown }>,
): Promise<RequestSession> {
	try {
		const result = await withDeadline(getSession(), REQUEST_SESSION_DEADLINE_MS);
		if (result === TIMED_OUT) return 'timeout';
		return isAuthRetryableFetchError(result.error) ? 'unavailable' : 'ready';
	} catch {
		return 'unavailable';
	}
}
