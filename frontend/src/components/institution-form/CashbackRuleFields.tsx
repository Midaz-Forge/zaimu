import type {
	CashbackDestinationType,
	CashbackPaymentScope,
	CashbackRule,
} from "@zaimu/finance/cashback-rules";
import { LuTrash2, LuX } from "react-icons/lu";
import { CurrencySelect } from "@/components/currency";
import { NetworkPicker } from "@/components/network-suggestions";
import { StoreSelect } from "@/components/stores/StoreSelect";
import { TagPicker } from "@/components/tags";
import { Button } from "@/components/ui/Button";
import { CheckboxField } from "@/components/ui/CheckboxField";
import { Chip } from "@/components/ui/Chip";
import { CustomSelect } from "@/components/ui/CustomSelect";
import { FormFieldRow } from "@/components/ui/FormFieldRow";
import { NumericField } from "@/components/ui/NumericField";
import { PercentageField } from "@/components/ui/PercentageField";
import { cashbackDestinationLabels, cashbackScopeLabels } from "./card-rules-summary";
import { DebouncedTextField } from "./DebouncedTextField";

const options = <Value extends string>(labels: Record<Value, string>) =>
	(Object.keys(labels) as Value[]).map(value => ({ label: labels[value], value }));

export function CashbackRuleFields({
	cardTiers = [],
	onChange,
	onRemove,
	rule,
}: {
	/** Tiers offered by the institution; empty hides the condition. */
	cardTiers?: string[];
	onChange: (rule: CashbackRule) => void;
	onRemove: () => void;
	rule: CashbackRule;
}) {
	const patch = (changes: Partial<CashbackRule>) => onChange({ ...rule, ...changes });
	const crypto = rule.destinationType === "CRYPTO";
	const addStore = (name: string) => {
		if (name && !rule.stores.includes(name)) patch({ stores: [...rule.stores, name] });
	};
	const restrictedStore = rule.restrictedStore ?? null;
	return (
		<div className="grid min-w-0 gap-4 rounded-xl border p-3">
			<FormFieldRow className="sm:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_minmax(0,1fr)]">
				<DebouncedTextField
					id={`cashback-name-${rule.id}`}
					label="Nome da regra"
					maxLength={100}
					onValueChange={name => patch({ name })}
					placeholder="Ex: Mercado Livre com Meli+"
					required
					value={rule.name}
				/>
				<PercentageField
					id={`cashback-rate-${rule.id}`}
					label="Cashback nacional"
					onValueChange={rate => patch({ rate: Number(rate) })}
					placeholder="1,30%"
					required
					value={String(rule.rate || "")}
				/>
				<PercentageField
					id={`cashback-international-rate-${rule.id}`}
					label="Cashback internacional"
					onValueChange={rate =>
						patch({ internationalRate: rate === "" ? undefined : Number(rate) })
					}
					placeholder="4,00%"
					value={rule.internationalRate ? String(rule.internationalRate) : ""}
				/>
			</FormFieldRow>
			<div className="grid min-w-0 gap-2">
				<StoreSelect label="Lojas" onValueChange={addStore} value="" />
				{rule.stores.length ? (
					<ul aria-label="Lojas da regra" className="m-0 flex list-none flex-wrap gap-1.5 p-0">
						{rule.stores.map(store => (
							<li key={store}>
								<Chip>
									{store}
									<Button
										aria-label={`Remover ${store}`}
										className="-mr-1.5 size-5"
										onClick={() =>
											patch({ stores: rule.stores.filter(item => item !== store) })
										}
										size="icon-sm"
										type="button"
										variant="ghost"
									>
										<LuX />
									</Button>
								</Chip>
							</li>
						))}
					</ul>
				) : (
					<p className="text-muted-foreground m-0 text-xs">
						Sem lojas escolhidas, vale para todas.
					</p>
				)}
			</div>
			<TagPicker
				label="Tags da compra"
				onValueChange={tags => patch({ tags })}
				value={rule.tags ?? []}
			/>
			{rule.tags?.length ? null : (
				<p className="text-muted-foreground m-0 text-xs">
					Sem tags escolhidas, vale para qualquer compra.
				</p>
			)}
			<div className="grid min-w-0 gap-2">
				<StoreSelect
					label="Conta restrita a uma loja"
					onValueChange={name => {
						if (name) patch({ restrictedStore: name });
					}}
					value=""
				/>
				{restrictedStore ? (
					<ul
						aria-label="Restrição de gasto da conta"
						className="m-0 flex list-none flex-wrap gap-1.5 p-0"
					>
						<li>
							<Chip>
								{restrictedStore}
								<Button
									aria-label={`Remover restrição de ${restrictedStore}`}
									className="-mr-1.5 size-5"
									onClick={() => patch({ restrictedStore: null })}
									size="icon-sm"
									type="button"
									variant="ghost"
								>
									<LuX />
								</Button>
							</Chip>
						</li>
					</ul>
				) : (
					<p className="text-muted-foreground m-0 text-xs">
						Sem loja escolhida, o destino fica livre para gastos.
					</p>
				)}
			</div>
			<CustomSelect
				label="Forma de pagamento"
				onValueChange={scope => patch({ paymentScope: scope as CashbackPaymentScope })}
				options={options(cashbackScopeLabels)}
				placeholder="Ex: Qualquer pagamento"
				value={rule.paymentScope}
			/>
			<FormFieldRow className="sm:grid-cols-2">
				<CustomSelect
					label="Conta que recebe"
					onValueChange={type =>
						patch({
							assetCode: type === "CRYPTO" ? "USDC" : crypto ? "BRL" : rule.assetCode,
							destinationType: type as CashbackDestinationType,
							networkId: null,
						})
					}
					options={options(cashbackDestinationLabels)}
					placeholder="Ex: Cashback"
					value={rule.destinationType}
				/>
				<CurrencySelect
					assetKind={crypto ? "crypto" : "fiat"}
					label="Moeda da conta"
					onValueChange={assetCode => patch({ assetCode })}
					placeholder={crypto ? undefined : "A da conta existente"}
					required={crypto}
					value={rule.assetCode ?? ""}
				/>
			</FormFieldRow>
			{crypto && (
				<NetworkPicker
					assetCode={rule.assetCode}
					onChange={networkId => patch({ networkId })}
					value={rule.networkId ?? null}
				/>
			)}
			<CheckboxField
				checkboxProps={{
					checked: rule.estimatedDays === null,
					onCheckedChange: checked => patch({ estimatedDays: checked === true ? null : 30 }),
				}}
			>
				Cai na hora da compra
			</CheckboxField>
			{rule.estimatedDays !== null && (
				<NumericField
					decimalScale={0}
					description="Fica como rascunho até o usuário ou a sincronização confirmar."
					id={`cashback-days-${rule.id}`}
					label="Cai em (dias)"
					onValueChange={days => patch({ estimatedDays: Number(days) })}
					placeholder="60"
					required
					value={String(rule.estimatedDays || "")}
				/>
			)}
			{cardTiers.length > 0 && (
				<fieldset className="m-0 min-w-0 border-0 p-0">
					<legend className="text-muted-foreground mb-1 p-0 text-[11px] font-bold tracking-[.08em] uppercase">
						Níveis do cartão
					</legend>
					<div className="flex flex-wrap gap-1">
						{cardTiers.map(tier => {
							const selected = (rule.cardTiers ?? []).some(
								item => item.toLocaleLowerCase("pt-BR") === tier.toLocaleLowerCase("pt-BR"),
							);
							return (
								<CheckboxField
									checkboxProps={{
										checked: selected,
										onCheckedChange: checked => {
											const current = rule.cardTiers ?? [];
											const next =
												checked === true
													? [...current, tier]
													: current.filter(
															item =>
																item.toLocaleLowerCase("pt-BR") !==
																tier.toLocaleLowerCase("pt-BR"),
														);
											patch({ cardTiers: next });
										},
									}}
									key={tier}
								>
									{tier}
								</CheckboxField>
							);
						})}
					</div>
					<p className="text-muted-foreground m-0 text-xs">
						Sem níveis escolhidos, vale para qualquer cartão.
					</p>
				</fieldset>
			)}
			<div className="flex flex-wrap items-center justify-between gap-2">
				<CheckboxField
					checkboxProps={{
						checked: rule.cumulative,
						onCheckedChange: checked => patch({ cumulative: checked === true }),
					}}
				>
					Acumula com as outras regras
				</CheckboxField>
				<Button className="ml-auto" onClick={onRemove} size="sm" type="button" variant="outline">
					<LuTrash2 /> Remover regra
				</Button>
			</div>
		</div>
	);
}
