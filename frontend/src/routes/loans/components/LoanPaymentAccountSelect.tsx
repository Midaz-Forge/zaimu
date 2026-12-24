import { useOwnerLabel } from "@/components/sharing";
import { Button } from "@/components/ui/Button";
import { CustomSelect } from "@/components/ui/CustomSelect";
import { Skeleton } from "@/components/ui/Skeleton";
import { primaryCurrency } from "@/lib/account-assets";
import { getFinancialAccountDisplayName } from "@/lib/financial-account";
import type { LoanPaymentAccounts } from "./use-loan-payment-accounts";

/** Account that pays the loan, limited to the lender's own accounts when its rule says so. */
export function LoanPaymentAccountSelect({
	accounts,
	description,
	onValueChange,
	rows,
	value,
}: {
	accounts: LoanPaymentAccounts;
	description?: string;
	onValueChange: (value: string) => void;
	/** `accounts.rows` narrowed to the loan's owner. */
	rows: readonly LoanPaymentAccounts["rows"][number][];
	value: string;
}) {
	const ownerLabel = useOwnerLabel();
	if (accounts.isPending) return <Skeleton className="h-20" />;
	if (accounts.isError)
		return (
			<p role="alert">
				Falha ao carregar contas.{" "}
				<Button onClick={() => void accounts.refetch()} type="button" variant="outline">
					Tentar novamente
				</Button>
			</p>
		);
	const hint = [
		description,
		accounts.onlyAt && `${accounts.onlyAt} só aceita pagamento por contas da própria instituição.`,
	]
		.filter(Boolean)
		.join(" ");
	return (
		<div className="space-y-1">
			<CustomSelect
				label="Conta de pagamento"
				onValueChange={onValueChange}
				options={[
					{ label: "Sem conta específica", special: true, value: "" },
					...rows.map(row => ({
						label: ownerLabel(
							`${getFinancialAccountDisplayName(row)} (${primaryCurrency(row) ?? "BRL"})`,
							row,
						),
						value: row.id,
					})),
				]}
				placeholder="Ex: Conta corrente"
				searchable
				value={value}
			/>
			{hint && <p className="text-muted-foreground text-xs">{hint}</p>}
		</div>
	);
}
