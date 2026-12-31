import { format } from "date-fns";
import { LuX } from "react-icons/lu";
import { Button } from "@/components/ui/Button";
import type { Boundary, CalendarRange } from "./range-calendar";

const SIDES = [
	{ clear: "Remover início", empty: "Sem início", label: "Início", side: "start" },
	{ clear: "Remover fim", empty: "Sem fim", label: "Fim", side: "end" },
] as const;

interface RangeBoundariesProps {
	active: Boundary;
	onClear: (side: Boundary) => void;
	onSelect: (side: Boundary) => void;
	range: CalendarRange;
}

/** Picks which side the next calendar click sets, and empties either one. */
export function RangeBoundaries({ active, onClear, onSelect, range }: RangeBoundariesProps) {
	return (
		<div className="grid grid-cols-2 gap-2">
			{SIDES.map(({ clear, empty, label, side }) => {
				const date = range[side];
				return (
					<div className="flex min-w-0 items-center gap-1" key={side}>
						<Button
							aria-pressed={active === side}
							className="h-auto min-w-0 flex-1 flex-col items-start gap-0 py-1.5"
							onClick={() => onSelect(side)}
							size="md"
							type="button"
							variant={active === side ? "accent" : "outline"}
						>
							<span className="text-muted-foreground text-[11px] font-medium">{label}</span>
							<span className="truncate tabular-nums">
								{date ? format(date, "dd/MM/yyyy") : empty}
							</span>
						</Button>
						{date && (
							<Button
								aria-label={clear}
								onClick={() => onClear(side)}
								size="icon-sm"
								type="button"
								variant="ghost"
							>
								<LuX />
							</Button>
						)}
					</div>
				);
			})}
		</div>
	);
}
