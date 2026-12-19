import type { ReactNode } from "react";

/** Shared card layout for a credit purchase: statement rows and import review rows use it. */
export function CreditPurchaseListItem({
	actions,
	amount,
	badges,
	compact = false,
	details,
	icon,
	meta,
	title,
}: {
	actions: ReactNode;
	amount: ReactNode;
	badges?: ReactNode;
	/** One-line layout for nested rows: no badges or details, amount and actions inline. */
	compact?: boolean;
	details?: ReactNode;
	icon?: ReactNode;
	meta: ReactNode;
	title: ReactNode;
}) {
	if (compact)
		return (
			<div className="bg-card/60 grid min-w-0 gap-2 rounded-lg border px-3 py-2 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center">
				<div className="min-w-0">
					<p className="truncate text-sm font-medium">{title}</p>
					<p className="text-muted-foreground truncate text-xs">{meta}</p>
				</div>
				<div className="flex min-w-0 flex-wrap items-center justify-end gap-2">
					<span className="text-sm tabular-nums">{amount}</span>
					{actions}
				</div>
			</div>
		);
	return (
		<div className="bg-card grid min-w-0 gap-3 rounded-xl border p-3 [contain-intrinsic-size:auto_96px] [content-visibility:auto] sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center">
			<div className="flex min-w-0 items-start gap-3">
				{icon}
				<div className="min-w-0 flex-1">
					<p className="truncate font-medium">{title}</p>
					<p className="text-muted-foreground truncate text-xs">{meta}</p>
					{details}
					{badges ? <div className="mt-2">{badges}</div> : null}
				</div>
			</div>
			<div className="grid min-w-0 justify-items-end gap-2">
				{amount}
				<div className="flex flex-wrap justify-end gap-2">{actions}</div>
			</div>
		</div>
	);
}
