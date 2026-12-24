import { MoneyField } from "@/components/ui/MoneyField";

export function BudgetAmountField({
	className,
	value,
	currency,
	disabled,
	onChange,
}: {
	className?: string;
	value?: number | null;
	currency: string;
	disabled: boolean;
	onChange: (value: number) => void;
}) {
	return (
		<MoneyField
			className={className}
			currencyCode={currency}
			disabled={disabled}
			id="budget-amount"
			label="Previsão mensal"
			onValueChange={value => onChange(Number(value))}
			rawValueName="budget-amount-raw"
			value={value ? String(value) : ""}
		/>
	);
}
