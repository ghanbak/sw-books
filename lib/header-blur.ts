/** The part of React Native's `Platform` these helpers read; passed in so they run in node tests. */
type PlatformInfo = { OS: string; Version: string | number };

/**
 * `headerBlurEffect` for a header that content scrolls under.
 *
 * Below iOS 26 a transparent header has nothing behind it once scrolled, so rows run through
 * the title, buttons and clock: give it a material. iOS 26+ draws its own scroll-edge effect,
 * and Android ignores the option.
 */
export function scrolledHeaderBlur({ OS, Version }: PlatformInfo): 'regular' | undefined {
	if (OS !== 'ios') return undefined;
	return Number.parseInt(String(Version), 10) < 26 ? 'regular' : undefined;
}

/**
 * Same for book detail, but an explicit `'none'` where no blur is wanted: the root stack sets a
 * material for every screen, and this screen must not inherit it.
 */
export function bookHeaderBlur(platform: PlatformInfo): 'regular' | 'none' {
	return scrolledHeaderBlur(platform) ?? 'none';
}
