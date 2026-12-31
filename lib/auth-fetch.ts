const REFRESH = '/auth/v1/token?grant_type=refresh_token';
const LOGOUT = '/auth/v1/logout?';
/** `getUser` and `updateUser` only, not `/user/identities` or other paths below it. */
const USER = /\/auth\/v1\/user(?:\?|$)/;

let closed = false;
let lastRefresh: string | undefined;
const ended = new Set<string>();
const inFlight = new Set<() => void>();

/**
 * From a sign-out timeout until the session is cleared, no refresh, revoke or user call may finish.
 * Without this, the auth-js call we gave up on could save the old session again (`updateUser` does,
 * #627), or clear the next user's.
 */
export function closeAuthRequests(): void {
	closed = true;
	for (const cancel of inFlight) cancel();
}

/** `cleared`: the session is gone, so its refresh stays refused (auth-js retries for about 25s). */
export function reopenAuthRequests(cleared: boolean): void {
	closed = false;
	if (cleared && lastRefresh) ended.add(lastRefresh);
}

export const areAuthRequestsClosed = () => closed;

/** The client's fetch. Only token refresh, sign-out and user requests are treated specially. */
export const authFetch: typeof fetch = async (input, init) => {
	const url = String(input);
	const isRefresh = url.includes(REFRESH);
	if (!isRefresh && !url.includes(LOGOUT) && !USER.test(url)) return fetch(input, init);

	// A thrown error reads as "offline" to auth-js, which then leaves storage alone.
	const body = String(init?.body);
	if (isRefresh) lastRefresh = body;
	if (closed || (isRefresh && ended.has(body))) throw new TypeError('Signed out');

	let cancel = () => {};
	const cancelled = new Promise<never>((_, reject) => {
		cancel = () => reject(new TypeError('Signed out'));
	});
	inFlight.add(cancel);
	try {
		return await Promise.race([fetchWhole(url, init), cancelled]);
	} finally {
		inFlight.delete(cancel);
	}
};

/** Reads the body too, so it can't arrive after the request was cancelled. */
async function fetchWhole(url: string, init?: RequestInit): Promise<Response> {
	const response = await fetch(url, init);
	const { status, statusText, headers } = response;
	return new Response((await response.text()) || null, { status, statusText, headers });
}
