import { isAuthRetryableFetchError } from '@supabase/supabase-js';

import { supabase } from './supabase';
import type { Database } from './types';

type AddOwnedRow = Database['public']['Functions']['add_owned_books']['Returns'][number];

export type AddOwnedBooksResponse = {
	data: AddOwnedRow[] | null;
	error: { code?: string; message: string } | null;
	status: number;
};

/**
 * Calls `add_owned_books` with `userId`'s own token, or not at all (#577). The RPC writes for
 * `auth.uid()`, and a plain `rpc()` reads the token again while it waits behind the auth lock,
 * so an Add started for one user could go out with the next user's token. supabase-js 2.103's
 * `fetchWithAuth` keeps an Authorization header the caller set.
 *
 * `status` 0 (unreachable) when the session can't be read offline; 401 when `userId` is gone.
 */
export async function addOwnedBooksAs(
	userId: string,
	bookIds: string[],
): Promise<AddOwnedBooksResponse> {
	const { data: auth, error: authError } = await supabase.auth.getSession();
	if (authError) {
		const status = isAuthRetryableFetchError(authError) ? 0 : 401;
		return { data: null, error: { message: authError.message }, status };
	}
	const session = auth.session;
	if (session?.user.id !== userId) {
		return { data: null, error: { message: 'Signed out before the add was sent.' }, status: 401 };
	}
	const { data, error, status } = await supabase
		.rpc('add_owned_books', { book_ids: bookIds })
		.setHeader('Authorization', `Bearer ${session.access_token}`);
	return { data, error, status };
}

/** `createOwnedAdder`'s `rpc` for the shelf provider. */
export async function addOwnedRpc(bookIds: string[], userId: string) {
	const { data, error, status } = await addOwnedBooksAs(userId, bookIds);
	if (error) console.warn('[user_books] addOwned failed, reverting:', error.message);
	return { rows: data, error, status };
}
