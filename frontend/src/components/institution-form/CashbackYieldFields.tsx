import type { CashbackYield } from "@zaimu/finance/institution-card-rules";
import { useId } from "react";
import { CheckboxField } from "@/components/ui/CheckboxField";
import { CustomSelect } from "@/components/ui/CustomSelect";
import { PercentageField } from "@/components/ui/PercentageField";

export const newCashbackYield = (): CashbackYield => ({ fixedRate: 10, period: "YEARLY" });

/** Fixed rate and period of the global cashback yield. */
export function CashbackYieldInputs({
	onChange,
	value,
}: {
	onChange: (value: CashbackYield) => void;
	value: CashbackYield;
}) {
	const id = useId();
	return (
		<div className="space-y-4">
			<PercentageField
				id={`${id}-cashback-yield-rate`}
				label="Taxa fixa"
				onValueChange={rate => onChange({ ...value, fixedRate: Number(rate) })}
				placeholder="10%"
				required
				value={String(value.fixedRate || "")}
			/>
			<CustomSelect
				label="Período do rendimento"
				onValueChange={period => onChange({ ...value, period: period as CashbackYield["period"] })}
				options={[
					{ label: "Mensal", value: "MONTHLY" },
					{ label: "Anual", value: "YEARLY" },
				]}
				placeholder="Ex: Anual"
				value={value.period}
			/>
		</div>
	);
}

/** Optional global yield of cashback rewards of an institution. */
export function CashbackYieldFields({
	disabled,
	onChange,
	value,
}: {
	disabled?: boolean;
	onChange: (value: CashbackYield | null) => void;
	value: CashbackYield | null | undefined;
}) {
	return (
		<div className="grid gap-4">
			<CheckboxField
				checkboxProps={{
					checked: value != null,
					disabled,
					onCheckedChange: checked => onChange(checked === true ? newCashbackYield() : null),
				}}
			>
				Cashback rende ao longo do tempo
			</CheckboxField>
			{value && <CashbackYieldInputs onChange={next => onChange(next)} value={value} />}
		</div>
	);
}
