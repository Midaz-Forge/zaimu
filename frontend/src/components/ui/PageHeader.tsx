import type { LinkProps } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import type { PageAction } from "./page-action";
import { PageActions } from "./PageActions";
import { PageBackButton } from "./PageBackButton";

export function PageHeader({
	actions,
	controls,
	backTo,
	className,
	description,
	subtitle,
	title,
}: {
	actions?: PageAction[];
	controls?: ReactNode;
	backTo?: LinkProps["to"];
	className?: string;
	description?: string;
	subtitle?: string;
	title: string;
}) {
	return (
		<header className={cn("space-y-6", className)}>
			{backTo && <PageBackButton to={backTo} />}
			<div className="flex flex-wrap items-end justify-between gap-5">
				<div
					className={cn("min-w-0", controls ? "basis-full sm:grow sm:basis-0" : "grow basis-full")}
				>
					{subtitle && (
						<p className="text-primary mb-1 text-xs font-bold tracking-[0.16em] uppercase">
							{subtitle}
						</p>
					)}
					<h1 className="text-3xl font-bold tracking-tight break-words sm:text-4xl">{title}</h1>
					{description && <p className="text-muted-foreground mt-2 max-w-2xl">{description}</p>}
				</div>
				{actions && <PageActions actions={actions} />}
				{controls}
			</div>
		</header>
	);
}
