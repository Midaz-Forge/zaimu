import { useState } from "react";
import { LuCheck } from "react-icons/lu";
import { ActionGroup } from "@/components/ui/ActionGroup";
import { Button } from "@/components/ui/Button";
import { CustomSelect } from "@/components/ui/CustomSelect";
import { type BankLoan, bankSyncApi } from "@/lib/api";
import { formatLocalDate } from "@/lib/date";
import { createCurrencyFormatter } from "@/lib/format-currency";
import { useResolveBankLoan } from "./use-resolve-bank-loan";

const NO_ACCOUNT = "none";

export function BankLoanPayment({
	currency,
	loanId,
	payment,
}: {
	currency: string;
	loanId: string;
	payment: BankLoan["payments"][number];
}) {
	const { pending, run } = useResolveBankLoan();
	const [choice, setChoice] = useState("");
	const money = createCurrencyFormatter(currency);
	return (
		<div className="space-y-3 rounded-lg border p-3">
			<p className="flex flex-wrap justify-between gap-2 text-sm">
				<span>{formatLocalDate(payment.date)}</span>
				<strong>{money.format(payment.amount)}</strong>
			</p>
			<CustomSelect
				disabled={pending}
				label="Como foi pago"
				onValueChange={setChoice}
				options={[
					{ label: "Registrar sem debitar conta", special: true, value: NO_ACCOUNT },
					...payment.candidates.map(candidate => ({
						label: `${formatLocalDate(candidate.date)} - ${candidate.description ?? "Saída"} - ${money.format(candidate.amount)}`,
						value: candidate.id,
					})),
				]}
				placeholder="Selecione a saída do extrato"
				value={choice}
			/>
			<ActionGroup>
				<Button
					disabled={pending || !choice}
					onClick={() =>
						void run(
							() =>
								bankSyncApi.resolveLoanPayment(
									loanId,
									payment.id,
									choice === NO_ACCOUNT ? null : choice,
								),
							"Pagamento registrado",
						)
					}
					size="sm"
				>
					<LuCheck />
					Registrar pagamento
				</Button>
			</ActionGroup>
		</div>
	);
}
