import type { InstitutionCardRules } from "@zaimu/finance/institution-card-rules";
import { useId } from "react";
import { CurrencySelect } from "@/components/currency";
import { CheckboxField } from "@/components/ui/CheckboxField";
import { FormFieldRow } from "@/components/ui/FormFieldRow";
import { NumericField } from "@/components/ui/NumericField";

type CardReward = NonNullable<InstitutionCardRules["cashback"]>;

export const newReward = (): CardReward => ({
	conversionAmount: null,
	conversionPoints: null,
	kind: "POINTS",
	rate: 1,
	spendAmount: 1,
	spendCurrency: "BRL",
});

/** Points settings of a card reward, for the institution or one of its profiles. */
export function CardRewardFields({
	onChange,
	reward,
}: {
	onChange: (reward: CardReward) => void;
	reward: CardReward;
}) {
	const id = useId();
	const setReward = (patch: Partial<CardReward>) => onChange({ ...reward, ...patch });
	return (
		<>
			<div className="grid gap-2">
				<FormFieldRow className="sm:grid-cols-3 [&>*:first-child]:col-span-full sm:[&>*:first-child]:col-span-1">
					<CurrencySelect
						assetKind="fiat"
						label="Moeda do gasto"
						onValueChange={spendCurrency =>
							setReward({ spendAmount: reward.spendAmount ?? 100, spendCurrency })
						}
						value={reward.spendCurrency ?? ""}
					/>
					<NumericField
						id={`${id}-reward-spend-amount`}
						label="Valor gasto"
						onValueChange={amount => setReward({ spendAmount: Number(amount) })}
						placeholder="1,00"
						required
						value={String((reward.spendAmount ?? 100) || "")}
					/>
					<NumericField
						id={`${id}-reward-rate`}
						label="Pontos ganhos"
						onValueChange={rate => setReward({ rate: Number(rate) })}
						placeholder="1,2"
						required
						value={String(reward.rate || "")}
					/>
				</FormFieldRow>
				<p className="text-muted-foreground text-xs">
					Compras em outra moeda são convertidas pela cotação da data da compra.
				</p>
			</div>
			<CheckboxField
				checkboxProps={{
					checked: reward.conversionPoints !== null,
					onCheckedChange: checked =>
						setReward({
							conversionAmount: checked === true ? 10 : null,
							conversionCurrency:
								checked === true ? (reward.conversionCurrency ?? "BRL") : undefined,
							conversionPoints: checked === true ? 1000 : null,
						}),
				}}
			>
				Converter pontos para exibição monetária
			</CheckboxField>
			{reward.conversionPoints !== null && (
				<FormFieldRow className="sm:grid-cols-3">
					<NumericField
						id={`${id}-conversion-points`}
						label="Pontos da conversão"
						onValueChange={points => setReward({ conversionPoints: Number(points) })}
						placeholder="1.000"
						required
						value={String(reward.conversionPoints || "")}
					/>
					<CurrencySelect
						assetKind="fiat"
						label="Moeda de referência"
						onValueChange={conversionCurrency => setReward({ conversionCurrency })}
						value={reward.conversionCurrency ?? ""}
					/>
					<NumericField
						id={`${id}-conversion-amount`}
						label="Valor de referência"
						onValueChange={amount => setReward({ conversionAmount: Number(amount) })}
						placeholder="10,00"
						required
						value={String(reward.conversionAmount || "")}
					/>
				</FormFieldRow>
			)}
		</>
	);
}
