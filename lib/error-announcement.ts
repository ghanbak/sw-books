/** Let the screen reader settle after the error replaces the old content (same as Search). */
export const ERROR_ANNOUNCE_DELAY_MS = 600;

/** What VoiceOver/TalkBack says for an error: the title, then the message when there is one. */
export function errorAnnouncement(title: string, message?: string | null): string {
	return message ? `${title}. ${message}` : title;
}
