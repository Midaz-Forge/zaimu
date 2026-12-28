import type { InstitutionCardRules } from "@zaimu/finance/institution-card-rules";
import { useId } from "react";
import { CurrencySelect } from "@/components/currency";
import { CheckboxField } from "@/components/ui/CheckboxField";
import { CustomSelect } from "@/components/ui/CustomSelect";
import { FormFieldRow } from "@/components/ui/FormFieldRow";
import { NumericField } from "@/components/ui/NumericField";
import { PercentageField } from "@/components/ui/PercentageField";

type CardReward = NonNullable<InstitutionCardRules["cashback"]>;

export const newReward = (kind: CardReward["kind"]): CardReward => ({
	conversionAmount: null,
	conversionPoints: null,
	kind,
	rate: 1,
	yieldPeriod: null,
	yieldReferencePercentage: null,
	yieldReferenceRate: null,
});

/** Settings of a card reward whose kind is already chosen, for the institution or one of its profiles. */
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
			{reward.kind === "CASHBACK" && (
				<div className="grid gap-4">
					<CheckboxField
						checkboxProps={{
							checked: !reward.assetCode,
							onCheckedChange: checked =>
								setReward({ assetCode: checked === true ? undefined : "BRL" }),
						}}
					>
						Receber cashback na moeda do cartão
					</CheckboxField>
					{reward.assetCode && (
						<CurrencySelect
							label="Moeda do cashback"
							onValueChange={assetCode => setReward({ assetCode })}
							value={reward.assetCode}
						/>
					)}
					<p className="text-muted-foreground text-xs">
						O cashback em outra moeda usa a cotação da data da compra. Para receber em
						criptomoeda, crie uma regra em "Cashback por loja e pagamento".
					</p>
				</div>
			)}
			{reward.kind === "CASHBACK" ? (
				<PercentageField
					id={`${id}-reward-rate`}
					label="Cashback"
					onValueChange={rate => setReward({ rate: Number(rate) })}
					placeholder="1,50%"
					required
					value={String(reward.rate || "")}
				/>
			) : (
				<NumericField
					id={`${id}-reward-rate`}
					label="Pontos a cada 100 unidades da moeda do cartão gastas"
					onValueChange={rate => setReward({ rate: Number(rate) })}
					placeholder="100"
					required
					value={String(reward.rate || "")}
				/>
			)}
			{reward.kind === "POINTS" && (
				<>
					<CheckboxField
						checkboxProps={{
							checked: reward.conversionPoints !== null,
							onCheckedChange: checked =>
								setReward({
									conversionAmount: checked === true ? 10 : null,
									conversionPoints: checked === true ? 1000 : null,
								}),
						}}
					>
						Converter pontos para exibição monetária
					</CheckboxField>
					{reward.conversionPoints !== null && (
						<FormFieldRow className="sm:grid-cols-2">
							<NumericField
								id={`${id}-conversion-points`}
								label="Pontos da conversão"
								onValueChange={points => setReward({ conversionPoints: Number(points) })}
								placeholder="1.000"
								required
								value={String(reward.conversionPoints || "")}
							/>
							<NumericField
								id={`${id}-conversion-amount`}
								label="Valor na moeda da conta"
								onValueChange={amount => setReward({ conversionAmount: Number(amount) })}
								placeholder="10,00"
								required
								value={String(reward.conversionAmount || "")}
							/>
						</FormFieldRow>
					)}
				</>
			)}
			<CheckboxField
				checkboxProps={{
					checked: reward.yieldPeriod !== null,
					onCheckedChange: checked =>
						setReward({
							yieldPeriod: checked === true ? "YEARLY" : null,
							yieldReferencePercentage: checked === true ? 100 : null,
							yieldReferenceRate: checked === true ? 10 : null,
						}),
				}}
			>
				Recompensa rende ao longo do tempo
			</CheckboxField>
			{reward.yieldPeriod !== null && (
				<div className="space-y-4">
					<FormFieldRow className="sm:grid-cols-2">
						<PercentageField
							id={`${id}-reward-yield-rate`}
							label="Taxa de referência"
							onValueChange={rate => setReward({ yieldReferenceRate: Number(rate) })}
							placeholder="10%"
							required
							value={String(reward.yieldReferenceRate || "")}
						/>
						<PercentageField
							id={`${id}-reward-yield-percentage`}
							label="Percentual da referência"
							onValueChange={percentage =>
								setReward({ yieldReferencePercentage: Number(percentage) })
							}
							placeholder="100%"
							required
							value={String(reward.yieldReferencePercentage || "")}
						/>
					</FormFieldRow>
					<CustomSelect
						label="Período do rendimento"
						onValueChange={period => setReward({ yieldPeriod: period as "MONTHLY" | "YEARLY" })}
						options={[
							{ label: "Mensal", value: "MONTHLY" },
							{ label: "Anual", value: "YEARLY" },
						]}
						placeholder="Ex: Anual"
						value={reward.yieldPeriod}
					/>
				</div>
			)}
		</>
	);
}
