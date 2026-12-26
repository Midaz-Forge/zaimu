import type { ReactNode } from "react";
import type { IconType } from "react-icons";
import { LuChevronDown, LuChevronUp } from "react-icons/lu";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { AuroraTile } from "@/components/ui/GlassDialog";

/** Collapsible glass card holding secondary list items, such as ended recurrences or settled loans. */
export function CollapsibleListCard({
	children,
	expanded,
	icon: Icon,
	label,
	onToggle,
	subject,
	summary,
}: {
	/** Items shown while expanded. */
	children?: ReactNode;
	expanded: boolean;
	icon: IconType;
	label: string;
	onToggle: () => void;
	/** What the button expands, for its accessible name: "recorrências inativas". */
	subject: string;
	summary: ReactNode;
}) {
	const Chevron = expanded ? LuChevronUp : LuChevronDown;

	return (
		<Card className="gap-0 rounded-[22px] py-0" role="region" variant="glass">
			<Button
				aria-expanded={expanded}
				aria-label={`${expanded ? "Minimizar" : "Expandir"} ${subject}`}
				className="h-auto w-full justify-start gap-3 rounded-none border-0 px-[18px] py-4 text-left font-normal whitespace-normal text-[#f4f4f8] hover:bg-white/2"
				onClick={onToggle}
				variant="ghost"
			>
				<AuroraTile size={36}>
					<Icon className="size-4" />
				</AuroraTile>
				<span className="min-w-0 flex-1">
					<span className="block text-[15px] font-bold">{label}</span>
					<span className="block text-[12.5px] text-[#8b8b9e]">{summary}</span>
				</span>
				<Chevron aria-hidden="true" className="size-[17px] text-[#a3a3b4]" />
			</Button>
			{expanded && children ? (
				<div className="[animation:zgRise_.25s_ease_both] border-t border-white/6">{children}</div>
			) : null}
		</Card>
	);
}
