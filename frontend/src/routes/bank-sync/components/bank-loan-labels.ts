import type { BankLoan } from "@/lib/api";

const reasonLabels: Record<NonNullable<BankLoan["reason"]>, string> = {
	ABANDONED:
		"O banco zerou o saldo sem informar a quitação. Pode ter sido portado, renegociado ou cancelado.",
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
	if (loan.ported) return "Portado";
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
