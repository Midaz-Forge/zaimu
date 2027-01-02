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
	...(kind === "POINTS" ? { spendAmount: 1, spendCurrency: "BRL" } : {}),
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
			)}
			{reward.kind === "POINTS" && (
				<>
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
