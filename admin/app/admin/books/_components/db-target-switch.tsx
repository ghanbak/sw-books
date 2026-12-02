'use client';

import { setDbTarget } from '@/app/_actions/db-target';
import { Switch } from '@/components/ui/switch';
import { callAction } from '@/lib/call-action';
import type { DbTarget } from '@/lib/supabase-admin';
import { cn } from '@/lib/utils';
import { useRouter } from 'next/navigation';
import { useId, useTransition } from 'react';
import { toast } from 'sonner';

/**
 * Toggle the admin's active database. Off = local, On = production. The switch is
 * named by the visible "Production" label, so its on/off state reads as Production.
 * Persists via the setDbTarget server action (cookie) and refreshes so the catalog
 * re-queries the chosen target. Production is highlighted so it's obvious when edits go live.
 */
export function DbTargetSwitch({ current }: { current: DbTarget }) {
	const router = useRouter();
	const [pending, start] = useTransition();
	const isProd = current === 'prod';
	const prodLabelId = useId();

	function toggle(checked: boolean) {
		const next: DbTarget = checked ? 'prod' : 'local';
		start(async () => {
			const res = await callAction(() => setDbTarget(next));
			if (!res.ok) {
				toast.error(`Switch failed: ${res.error.message}`);
				return;
			}
			router.refresh();
			toast.message(next === 'prod' ? 'Switched to Production' : 'Switched to Local');
		});
	}

	return (
		<span className="inline-flex items-center gap-2">
			<span className={cn('text-xs', isProd ? 'text-muted-foreground' : 'text-foreground')}>
				Local
			</span>
			<Switch
				checked={isProd}
				onCheckedChange={toggle}
				disabled={pending}
				aria-labelledby={prodLabelId}
				className={cn(isProd && 'data-[state=checked]:bg-saber-yellow')}
			/>
			<span
				id={prodLabelId}
				className={cn(
					'text-xs',
					isProd ? 'font-medium text-saber-yellow' : 'text-muted-foreground',
				)}
			>
				Production
			</span>
		</span>
	);
}
