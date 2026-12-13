import { GoogleSignin } from '@react-native-google-signin/google-signin';
import { type Session, type User, isAuthRetryableFetchError } from '@supabase/supabase-js';
import * as AppleAuthentication from 'expo-apple-authentication';
import * as Crypto from 'expo-crypto';
import { type ReactNode, createContext, useContext, useEffect, useState } from 'react';

import { findAppleSubject } from '../supabase/functions/_shared/account-deletion';
import {
	clearPendingAppleName,
	readPendingAppleName,
	savePendingAppleName,
} from './pending-apple-name';
import {
	GET_SESSION_DEADLINE_MS,
	TIMED_OUT,
	createSessionGate,
	isRestoredSession,
	readStoredSession,
	restoreStoredSession,
	withDeadline,
} from './session-restore';
import { supabase } from './supabase';

type AuthContextValue = {
	session: Session | null;
	user: User | null;
	loading: boolean;
	/** Signed in from storage; the server hasn't confirmed the session yet (e.g. offline launch). */
	restored: boolean;
};

const AuthContext = createContext<AuthContextValue>({
	session: null,
	user: null,
	loading: true,
	restored: false,
});

/**
 * Read the stored session at launch. Never rejects: a failed storage read
 * (full disk, corrupt AsyncStorage DB) resolves to `null` so the auth gate
 * clears its spinner and falls through to login instead of hanging.
 *
 * Settles within about 5s. When the token can't be refreshed (offline, or auth-js is still
 * retrying), resolves the stored session as restored; auth events then confirm or end it.
 */
export async function resolveInitialSession(
	getSession: () => Promise<{ data: { session: Session | null }; error?: unknown }>,
	readStored: () => Promise<Session | null> = () => readStoredSession(),
): Promise<Session | null> {
	let result: Awaited<ReturnType<typeof getSession>> | typeof TIMED_OUT;
	try {
		result = await withDeadline(getSession(), GET_SESSION_DEADLINE_MS);
	} catch (err) {
		console.warn('[auth] getSession failed:', err);
		return null;
	}
	if (result === TIMED_OUT) return restoreStoredSession(readStored);
	const { session } = result.data;
	// Only for a session the client vouches for, never a restored one.
	if (session) flushPendingAppleName().catch(() => {});
	if (!session && isAuthRetryableFetchError(result.error)) return restoreStoredSession(readStored);
	return session;
}

export function AuthProvider({ children }: { children: ReactNode }) {
	const [session, setSession] = useState<Session | null>(null);
	const [loading, setLoading] = useState(true);

	useEffect(() => {
		GoogleSignin.configure({
			webClientId: process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID,
			iosClientId: process.env.EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID,
		});

		const gate = createSessionGate(setSession);

		resolveInitialSession(() => supabase.auth.getSession()).then((initialSession) => {
			gate.onInitial(initialSession);
			setLoading(false);
		});

		const {
			data: { subscription },
		} = supabase.auth.onAuthStateChange((event, newSession) => {
			gate.onEvent(event, newSession);
		});

		return () => {
			gate.stop();
			subscription.unsubscribe();
		};
	}, []);

	return (
		<AuthContext.Provider
			value={{
				session,
				user: session?.user ?? null,
				loading,
				restored: isRestoredSession(session),
			}}
		>
			{children}
		</AuthContext.Provider>
	);
}

export function useAuth() {
	return useContext(AuthContext);
}

export async function signInWithGoogle() {
	await GoogleSignin.hasPlayServices();
	const response = await GoogleSignin.signIn();

	if (response.type !== 'success') return;

	const idToken = response.data.idToken;
	if (!idToken) throw new Error('Google did not return an ID token.');

	const { error } = await supabase.auth.signInWithIdToken({
		provider: 'google',
		token: idToken,
	});
	if (error) throw error;
}

/**
 * Show the Apple sign-in sheet with a fresh nonce. Shared by sign-in and the
 * account-deletion re-auth (`lib/account.ts`), which needs `authorizationCode`.
 */
export async function requestAppleCredential(
	requestedScopes: AppleAuthentication.AppleAuthenticationScope[] = [],
) {
	const rawNonce = Crypto.randomUUID();
	const hashedNonce = await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, rawNonce);
	const credential = await AppleAuthentication.signInAsync({ requestedScopes, nonce: hashedNonce });
	return { credential, rawNonce };
}

export async function signInWithApple() {
	const { credential, rawNonce } = await requestAppleCredential([
		AppleAuthentication.AppleAuthenticationScope.FULL_NAME,
		AppleAuthentication.AppleAuthenticationScope.EMAIL,
	]);

	if (!credential.identityToken) {
		throw new Error('Apple did not return an identity token.');
	}

	const fullName = [credential.fullName?.givenName, credential.fullName?.familyName]
		.filter(Boolean)
		.join(' ');

	// Persist before the Supabase call — Apple won't return this again.
	if (fullName) {
		await savePendingAppleName({ appleUserId: credential.user, name: fullName });
	}

	const { error } = await supabase.auth.signInWithIdToken({
		provider: 'apple',
		token: credential.identityToken,
		nonce: rawNonce,
	});
	if (error) throw error;

	// Sign-in already succeeded; a failed name sync must not surface as a sign-in error.
	// The pending name stays in storage and the cold-launch flush retries it.
	await flushPendingAppleName().catch(() => {});
}

async function flushPendingAppleName() {
	const pending = await readPendingAppleName();
	if (!pending) return;

	const {
		data: { user },
	} = await supabase.auth.getUser();
	if (!user) return;

	// Someone else's name (or no identities to check): keep it for its owner's next sign-in.
	if (findAppleSubject(user) !== pending.appleUserId) return;

	if (user.user_metadata?.full_name) {
		await clearPendingAppleName();
		return;
	}

	// `getUser` can answer late: auth-js holds it until a stuck refresh ends, and by then someone
	// else may be signed in. `updateUser` saves to whoever is signed in now (#627).
	const { data: current } = await supabase.auth.getSession();
	if (current.session?.user.id !== user.id) return;

	const { error } = await supabase.auth.updateUser({
		data: { full_name: pending.name },
	});
	if (!error) {
		await clearPendingAppleName();
	}
}
