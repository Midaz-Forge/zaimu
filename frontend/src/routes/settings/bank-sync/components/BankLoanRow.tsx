import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { LuArrowRightLeft, LuDownload, LuEye, LuEyeOff, LuRotateCcw } from "react-icons/lu";
import { ActionGroup } from "@/components/ui/ActionGroup";
import { Button } from "@/components/ui/Button";
import { Callout } from "@/components/ui/Callout";
import { type BankLoan, bankSyncApi } from "@/lib/api";
import { formatLocalDate } from "@/lib/date";
import { createCurrencyFormatter } from "@/lib/format-currency";
import { bankLoanReason, bankLoanStatus, canBePorted } from "./bank-loan-labels";
import { BankLoanForm } from "./BankLoanForm";
import { BankLoanPayment } from "./BankLoanPayment";
import { useResolveBankLoan } from "./use-resolve-bank-loan";

export function BankLoanRow({ loan, loans }: { loan: BankLoan; loans: BankLoan[] }) {
	const [form, setForm] = useState<"IMPORT" | "PORTABILITY" | null>(null);
	const { pending, run } = useResolveBankLoan();
	const money = createCurrencyFormatter(loan.currency);
	const reason = bankLoanReason(loan);
	const portable = canBePorted(loan);
	const details = [
		money.format(loan.principal),
		loan.totalInstallments
			? `${loan.paidInstallments ?? 0}/${loan.totalInstallments} parcelas pagas`
			: null,
		loan.installmentAmount ? `parcela de ${money.format(loan.installmentAmount)}` : null,
		loan.startDate ? `contratado em ${formatLocalDate(loan.startDate)}` : null,
	].filter(Boolean);
	return (
		<article className="grid min-w-0 gap-3 rounded-lg border p-4">
			<div className="min-w-0">
				<p className="font-medium break-words">{loan.name}</p>
				<p className="text-muted-foreground text-xs">
					{loan.kind === "FINANCING" ? "Financiamento" : loan.payroll ? "Consignado" : "Empréstimo"}{" "}
					- {bankLoanStatus(loan)}
				</p>
				<p className="text-muted-foreground text-sm">{details.join(" · ")}</p>
				{loan.contractNumber && (
					<p className="text-muted-foreground text-xs break-all">Contrato {loan.contractNumber}</p>
				)}
			</div>
			{reason && <Callout tone="warning">{reason}</Callout>}
			{portable && loan.successor && !form && (
				<Callout tone="info">
					Provável portabilidade para {loan.successor.name}
					{loan.successor.startDate
						? `, contratado em ${formatLocalDate(loan.successor.startDate)}`
						: ""}
					.{loan.successor.loanId ? "" : " Importe esse contrato primeiro para vinculá-los."}
				</Callout>
			)}
			{loan.payments.length > 0 && (
				<div className="space-y-3">
					<p className="text-sm">
						O banco confirmou {loan.payments.length === 1 ? "este pagamento" : "estes pagamentos"}
						, mas não há uma saída correspondente no extrato:
					</p>
					{loan.payments.map(payment => (
						<BankLoanPayment
							currency={loan.currency}
							key={payment.id}
							loanId={loan.id}
							payment={payment}
						/>
					))}
				</div>
			)}
			{form ? (
				<BankLoanForm loan={loan} loans={loans} mode={form} onClose={() => setForm(null)} />
			) : (
				<ActionGroup>
					{loan.state === "PENDING" && (
						<Button
							disabled={pending}
							onClick={() => setForm("IMPORT")}
							size="sm"
							variant={portable ? "outline" : "default"}
						>
							<LuDownload />
							Importar
						</Button>
					)}
					{portable && (
						<Button
							disabled={pending}
							onClick={() => setForm("PORTABILITY")}
							size="sm"
							variant={loan.state === "PENDING" ? "default" : "outline"}
						>
							<LuArrowRightLeft />
							Vincular portabilidade
						</Button>
					)}
					{loan.loanId && (
						<Button asChild size="sm" variant="outline">
							<Link search={{ loan: loan.loanId } as never} to="/loans">
								<LuEye />
								Ver empréstimo
							</Link>
						</Button>
					)}
					{loan.state === "PENDING" && (
						<Button
							disabled={pending}
							onClick={() =>
								void run(
									() => bankSyncApi.resolveLoan(loan.id, { action: "IGNORE" }),
									"Contrato ignorado",
								)
							}
							size="sm"
							variant="outline"
						>
							<LuEyeOff />
							Ignorar
						</Button>
					)}
					{loan.state === "IGNORED" && (
						<Button
							disabled={pending}
							onClick={() =>
								void run(
									() => bankSyncApi.resolveLoan(loan.id, { action: "REOPEN" }),
									"Contrato reavaliado",
								)
							}
							size="sm"
							variant="outline"
						>
							<LuRotateCcw />
							Reconsiderar
						</Button>
					)}
				</ActionGroup>
			)}
		</article>
	);
}
