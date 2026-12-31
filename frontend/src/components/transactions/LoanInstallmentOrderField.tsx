import { CustomSelect } from "@/components/ui/CustomSelect";

/** Chooses whether an associated loan payment settles the first or the last pending installments. */
export function LoanInstallmentOrderField({
	onValueChange,
	value,
}: {
	onValueChange: (mode: "FRONT" | "BACK") => void;
	value: "FRONT" | "BACK";
}) {
	return (
		<CustomSelect
			label="Parcelas do empréstimo"
			onValueChange={value => onValueChange(value as "FRONT" | "BACK")}
			options={[
				{ label: "Primeiras parcelas", value: "FRONT" },
				{ label: "Últimas parcelas", value: "BACK" },
			]}
			placeholder="Ex: Primeiras parcelas"
			value={value}
			variant="glass"
		/>
	);
}
