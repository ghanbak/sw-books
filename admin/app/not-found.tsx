import type { Metadata } from 'next';
import Link from 'next/link';
import { InfoPage } from './_components/info-page';

export const metadata: Metadata = {
	title: 'Page not found — Ossus Archives',
	description: 'This page doesn’t exist or has moved.',
};

const LINK = 'text-saber-blue underline underline-offset-2';

export default function NotFound() {
	return (
		<InfoPage title="Page not found">
			<p className="text-muted-foreground text-sm leading-relaxed">
				This page doesn’t exist or has moved. Go to the{' '}
				<Link className={LINK} href="/">
					home page
				</Link>
				,{' '}
				<Link className={LINK} href="/support">
					Support
				</Link>
				, or the{' '}
				<Link className={LINK} href="/privacy">
					Privacy Policy
				</Link>
				.
			</p>
		</InfoPage>
	);
}
