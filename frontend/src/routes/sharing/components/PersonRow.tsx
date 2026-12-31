import type { ReactNode } from "react";

/** One fact about the relationship with a person: what it is, its current state and what can be done about it. */
export function PersonRow({
	actions,
	children,
	label,
}: {
	actions?: ReactNode;
	children: ReactNode;
	label: string;
}) {
	return (
		<div className="grid min-w-0 gap-x-4 gap-y-2 border-t pt-3 sm:grid-cols-[11rem_minmax(0,1fr)_auto] sm:items-center">
			<dt className="text-muted-foreground text-sm">{label}</dt>
			<dd className="m-0 grid min-w-0 gap-2 text-sm">{children}</dd>
			{actions ? <dd className="m-0 flex flex-wrap gap-2 sm:justify-end">{actions}</dd> : null}
		</div>
	);
}
