import { LuListChecks } from "react-icons/lu";
import { Button } from "@/components/ui/Button";
import { NumericField } from "@/components/ui/NumericField";

/** How many installments to advance, with a shortcut that fills in every remaining one (payoff). */
export function InstallmentCountField({
	description,
	id,
	onValueChange,
	remaining,
	value,
}: {
	/** Shown below the field and the button, so both stay aligned. */
	description?: string;
	id: string;
	onValueChange: (value: string) => void;
	remaining: number;
	value: string;
}) {
	return (
		<div className="grid grid-cols-[minmax(0,1fr)_auto] items-end gap-2">
			<NumericField
				decimalScale={0}
				id={id}
				label="Quantidade de parcelas"
				onValueChange={onValueChange}
				placeholder="3"
				required
				value={value}
			/>
			<Button
				disabled={!remaining || Number(value) === remaining}
				onClick={() => onValueChange(String(remaining))}
				size="2xl"
				type="button"
				variant="outline"
			>
				<LuListChecks />
				Todas ({remaining})
			</Button>
			{description && <p className="text-muted-foreground col-span-full text-xs">{description}</p>}
		</div>
	);
}
