import type { BankLoan } from "@/lib/api";
import { formatLocalDate } from "@/lib/date";
import { createCurrencyFormatter } from "@/lib/format-currency";
import { loanAwaitsUser } from "./bank-sync-pendencies";

const reasonLabels: Record<NonNullable<BankLoan["reason"]>, string> = {
	ABANDONED:
		"O banco zerou o saldo sem informar a quitação. Pode ter sido portabilizado, renegociado ou cancelado.",
	AMBIGUOUS: "Há empréstimos parecidos no Zaimu. Confirme se é um deles ou importe como novo.",
	INSTITUTION: "Este banco ainda não está cadastrado no Zaimu. Escolha a instituição financeira.",
	MISSING_DATA:
		"O banco não informou datas ou valores suficientes. Vincule a um empréstimo que você já cadastrou.",
	RECURRENCE:
		"Consignado é descontado do salário. Associe a recorrência que recebe o salário para importá-lo.",
};

export function bankLoanStatus(loan: BankLoan) {
	if (loan.state === "IGNORED") return "Ignorado";
	if (loan.state === "PENDING") return "Aguardando você";
	if (loan.ported) return "Portabilizado";
	return loan.settledOn ? "Quitado" : "Vinculado";
}
export const bankLoanReason = (loan: BankLoan) =>
	loan.state === "PENDING" && loan.reason ? reasonLabels[loan.reason] : null;
/** Closed for the bank and not yet joined to the contract that replaced it. */
export const canBePorted = (loan: BankLoan) =>
	!loan.ported && loan.state !== "IGNORED" && (loan.reason === "ABANDONED" || Boolean(loan.settledOn));
/** The salary pays only contracts that are still running. */
export const needsRecurrence = (loan: BankLoan) =>
	loan.payroll && !loan.settledOn && loan.reason !== "ABANDONED";
/** Element id of a contract's card, so another contract can link to it. */
export const bankLoanAnchor = (id: string) => `bank-loan-${id}`;
/**
 * Announces the contract that probably replaced this one by what distinguishes it from the
 * current contract. Bank product names repeat across contracts ("Empréstimo Pessoal
 * Consignado"), so the name only appears when it differs; otherwise the contract number,
 * value and date identify it. `label` links to `target`: the loan once imported, otherwise the
 * contract's card, which is only on screen while it awaits the user.
 */
export function portabilityNotice(loan: BankLoan, successor: BankLoan | undefined) {
	const notice = loan.successor;
	if (!notice) return null;
	const name = successor?.name ?? notice.name;
	const differentName = name && name !== loan.name ? name : null;
	const number = successor?.contractNumber ?? null;
	const label = differentName ?? (number ? `contrato ${number}` : "outro contrato");
	const money = createCurrencyFormatter(successor?.currency ?? loan.currency);
	const installments = successor?.totalInstallments ? `${successor.totalInstallments} parcelas` : null;
	const startDate = successor?.startDate ?? notice.startDate;
	const details = [
		differentName && number ? `contrato ${number}` : null,
		successor ? `${money.format(successor.principal)}${installments ? ` em ${installments}` : ""}` : null,
		startDate ? `contratado em ${formatLocalDate(startDate)}` : null,
	].filter(Boolean);
	const imported = successor?.loanId ?? notice.loanId;
	const card = successor && loanAwaitsUser(successor) ? successor.id : null;
	return {
		after: `${details.length ? `, ${details.join(" · ")}` : ""}.${
			imported ? "" : " Importe o contrato novo primeiro para vinculá-lo."
		}`,
		before: `Provável portabilidade para ${!differentName && number ? "o " : ""}`,
		label,
		target: imported
			? { id: imported, kind: "LOAN" as const }
			: card
				? { id: card, kind: "CARD" as const }
				: null,
	};
}
/**
 * Local loans compatible with a bank contract, most likely first. Loans the backend did not
 * match as candidates (another lender, value or period) are never offered for reconciliation.
 */
export function candidateLoans<Row extends { id: string }>(
	candidateIds: string[],
	locals: Row[],
	unavailable = new Set<string>(),
) {
	const byId = new Map(locals.map(row => [row.id, row]));
	return candidateIds.flatMap(id => {
		const row = byId.get(id);
		return row && !unavailable.has(id) ? [row] : [];
	});
}
