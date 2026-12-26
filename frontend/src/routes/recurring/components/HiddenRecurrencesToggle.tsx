import type { ReactNode } from "react";
import { LuEyeOff } from "react-icons/lu";
import { CollapsibleListCard } from "@/components/ui/CollapsibleListCard";

export function formatRecurrenceCount(count: number) {
	return `${count} ${count === 1 ? "recorrência" : "recorrências"}`;
}

/** Collapsible glass card holding the paused and ended recurrences. */
export function HiddenRecurrencesToggle({
	children,
	description = "pausadas ou encerradas",
	expanded,
	hiddenCount,
	label,
	onClick,
}: {
	/** Rows shown while expanded. */
	children?: ReactNode;
	description?: string;
	expanded: boolean;
	hiddenCount: number;
	label: string;
	onClick: () => void;
}) {
	return (
		<CollapsibleListCard
			expanded={expanded}
			icon={LuEyeOff}
			label={label}
			onToggle={onClick}
			subject={`recorrências ${label.toLowerCase()}`}
			summary={`${formatRecurrenceCount(hiddenCount)} · ${description}`}
		>
			{children}
		</CollapsibleListCard>
	);
}
