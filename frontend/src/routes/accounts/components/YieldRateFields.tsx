import { CustomSelect } from "@/components/ui/CustomSelect";
import { PercentageField } from "@/components/ui/PercentageField";
import { YieldTaxFields } from "./YieldTaxFields";

export interface YieldRateFieldsProps {
	allowReference: boolean;
	fixedRate: string;
	period: "MONTHLY" | "YEARLY";
	referencePercentage: string;
	referenceType: string;
	taxRate: string;
	taxIds: string[];
	taxModes: Record<string, "DAILY" | "ON_REDEMPTION">;
	onFixedRateChange: (rate: string) => void;
	onPeriodChange: (period: "MONTHLY" | "YEARLY") => void;
	onReferencePercentageChange: (percentage: string) => void;
	onReferenceTypeChange: (rate: "" | "CDI" | "SELIC" | "IPCA" | "TR") => void;
	onTaxRateChange: (rate: string) => void;
	onTaxIdsChange: (type: string[]) => void;
	onTaxModesChange: (modes: Record<string, "DAILY" | "ON_REDEMPTION">) => void;
}

/** Reference rate, fixed rate and taxes, shared by an account's own rule and by account profiles. */
export function YieldRateFields({
	idPrefix,
	allowReference,
	fixedRate,
	period,
	referencePercentage,
	referenceType,
	taxRate,
	taxIds,
	taxModes,
	onFixedRateChange,
	onPeriodChange,
	onReferencePercentageChange,
	onReferenceTypeChange,
	onTaxRateChange,
	onTaxIdsChange,
	onTaxModesChange,
}: YieldRateFieldsProps & { idPrefix: string }) {
	const hasReference = Boolean(referenceType);
	return (
		<div className="grid gap-4">
			<p className="text-muted-foreground text-xs">
				Preencha a taxa de referência, a taxa fixa ou ambas.
			</p>
			<div className="@container grid gap-4 @md:grid-cols-2">
				{allowReference && (
					<CustomSelect
						label="Taxa de referência"
						onValueChange={value =>
							onReferenceTypeChange(value as "CDI" | "SELIC" | "IPCA" | "TR")
						}
						options={[
							{ label: "CDI", value: "CDI" },
							{ label: "Taxa Selic", value: "SELIC" },
							{ label: "IPCA", value: "IPCA" },
							{ label: "TR", value: "TR" },
						]}
						placeholder="Selecione indicador"
						value={referenceType}
					/>
				)}
				{allowReference && (
					<PercentageField
						id={`${idPrefix}-reference-percentage`}
						label="Percentual da referência"
						onValueChange={onReferencePercentageChange}
						placeholder="105%"
						required={hasReference}
						value={referencePercentage}
					/>
				)}
				<PercentageField
					id={`${idPrefix}-fixed-rate`}
					label="Taxa fixa"
					onValueChange={onFixedRateChange}
					placeholder="0,5%"
					value={fixedRate}
				/>
				<YieldTaxFields
					id={`${idPrefix}-tax-rate`}
					onTaxIdsChange={onTaxIdsChange}
					onTaxModesChange={onTaxModesChange}
					onTaxRateChange={onTaxRateChange}
					taxIds={taxIds}
					taxModes={taxModes}
					taxRate={taxRate}
				/>
				{Boolean(fixedRate) && (
					<CustomSelect
						label="Período"
						onValueChange={value => onPeriodChange(value as "MONTHLY" | "YEARLY")}
						options={[
							{ label: "Ao mês (21 dias úteis)", value: "MONTHLY" },
							{ label: "Ao ano (252 dias úteis)", value: "YEARLY" },
						]}
						placeholder="Selecione o período"
						required={Boolean(fixedRate)}
						value={period}
					/>
				)}
			</div>
		</div>
	);
}
