import type { ReactNode } from "react";

export function ProposalComparisonSection({ children, title }: { children: ReactNode; title: string }) {
	return (
		<section className="grid min-w-0 gap-3">
			<h3 className="font-semibold">{title}</h3>
			{children}
		</section>
	);
}
