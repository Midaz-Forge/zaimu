import { useQuery } from "@tanstack/react-query";
import { useNetworks } from "@/components/network-suggestions/useNetworks";
import { OptionPicker } from "@/components/transactions/NewTransactionDialog/OptionPicker";
import { useAccountOptions } from "@/components/transactions/NewTransactionDialog/use-account-options";
import { CheckboxField } from "@/components/ui/CheckboxField";
import { CustomSelect } from "@/components/ui/CustomSelect";
import { FormFieldRow } from "@/components/ui/FormFieldRow";
import { NumericField } from "@/components/ui/NumericField";
import { PercentageField } from "@/components/ui/PercentageField";
import { networkName } from "@/lib/account-assets";
import { dataService } from "@/lib/dataService";
import { queryKeys, useCacheIdentity } from "@/lib/query-cache";
import { cashbackDestinations, type CashbackProgramDraft } from "./program-input";

/** Account, percentage and deadline of a program's cashback, for the new purchase flows and the edit dialogs. */
export function CashbackProgramFields({
	appearance = "default",
	currency,
	error,
	onChange,
	value,
}: {
	appearance?: "default" | "flow";
	/** Purchase currency, used by accounts that hold nothing yet. */
	currency: string;
	error?: string | null;
	onChange: (value: CashbackProgramDraft) => void;
	value: CashbackProgramDraft;
}) {
	const identity = useCacheIdentity();
	const accountOptions = useAccountOptions();
	const networks = useNetworks();
	const accounts = useQuery({
		enabled: identity !== null,
		queryFn: () => dataService.accounts.getAll(),
		queryKey: queryKeys.accounts.list(identity!),
	});
	const options = cashbackDestinations(accounts.data ?? [], currency).map(destination => {
		const option = accountOptions.account(destination.account);
		const asset = destination.networkId
			? `${destination.assetCode} · ${networkName(networks.data, destination.networkId)}`
			: null;
		return {
			...option,
			label: asset ? `${option.label} (${asset})` : option.label,
			value: destination.value,
		};
	});
	const onDestination = (destination: string) => onChange({ ...value, destination });
	return (
		<div className="grid min-w-0 gap-3">
			{appearance === "flow" ? (
				<OptionPicker
					id="cashback-destination"
					label="Conta que recebe"
					loadError={accounts.isError}
					loading={accounts.isPending}
					onRetry={() => void accounts.refetch()}
					onValueChange={onDestination}
					options={options}
					placeholder="Ex: Méliuz"
					required
					searchable
					value={value.destination}
				/>
			) : (
				<CustomSelect
					disabled={accounts.isPending}
					label="Conta que recebe"
					onValueChange={onDestination}
					options={options.map(({ label, value }) => ({ label, value }))}
					placeholder="Ex: Méliuz"
					required
					searchable
					value={value.destination || undefined}
				/>
			)}
			<FormFieldRow className="grid-cols-2">
				<PercentageField
					id="cashback-rate"
					label="Cashback"
					onValueChange={rate => onChange({ ...value, rate })}
					placeholder="2,00%"
					required
					value={value.rate}
				/>
				<NumericField
					decimalScale={0}
					disabled={value.instant}
					id="cashback-days"
					label="Cai em (dias)"
					onValueChange={days => onChange({ ...value, days })}
					placeholder="60"
					required={!value.instant}
					value={value.instant ? "" : value.days}
				/>
			</FormFieldRow>
			<CheckboxField
				checkboxProps={{
					checked: value.instant,
					onCheckedChange: checked => onChange({ ...value, instant: checked === true }),
				}}
			>
				Cai na hora da compra
			</CheckboxField>
			{!value.instant && (
				<p className="text-muted-foreground m-0 text-xs">
					Fica como rascunho até você ou a sincronização confirmar. O prazo é só uma estimativa.
				</p>
			)}
			{error && (
				<p className="text-destructive m-0 text-sm" role="alert">
					{error}
				</p>
			)}
		</div>
	);
}
