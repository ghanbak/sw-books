import { Analytics } from '@vercel/analytics/next';
import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import './globals.css';

export const metadata: Metadata = {
	title: 'Ossus Archives',
	description: 'Track your Star Wars book collection across Canon and Legends.',
};

export default function RootLayout({ children }: { children: ReactNode }) {
	return (
		<html lang="en" className="dark">
			<body className="min-h-screen bg-background text-foreground antialiased">
				{children}
				<Analytics />
			</body>
		</html>
	);
}
