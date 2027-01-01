import { queryRaw } from "~/shared/infra/sql";
import {
	installmentValue,
	type LenderIdentity,
	matchLocalLoans,
	remainingInstallments,
	suggestSuccessor,
} from "../domain/loan-reconciliation";
import {
	bankLender,
	type LoanReason,
	type LoanState,
	paymentExpenses,
	selectBankLoans,
	unlinkedLoans,
} from "./loans";

/** Bank contracts of the user with what the screen needs to answer the pending ones. */
export async function listBankLoans(userId: string) {
	const [rows, locals] = await Promise.all([selectBankLoans(userId), unlinkedLoans(userId)]);
	const connections = [...new Set(rows.flatMap(row => row.connectionId ?? []))];
	const lenders = new Map<string | null, LenderIdentity>(
		await Promise.all(
			connections.map(async id => [id, await bankLender(userId, id)] as [string, LenderIdentity]),
		),
	);
	const linked = rows.flatMap(row => row.loanId ?? []);
	const chained = new Set(
		linked.length
			? (
					await queryRaw<{ id: string }>(
						`SELECT "id" FROM "Loan" WHERE "id"=ANY($1::text[]) AND "contractBook"->>'successorLoanId' IS NOT NULL`,
						[linked],
					)
				).map(row => row.id)
			: [],
	);
	const pendingPayments = (row: (typeof rows)[number]) =>
		row.snapshot.payments.filter(payment => row.payments[payment.id]?.status === "PENDING");
	const key = (row: (typeof rows)[number], paymentId: string) => `${row.id}:${paymentId}`;
	const expenses = await paymentExpenses(
		userId,
		rows.flatMap(row =>
			pendingPayments(row).map(payment => ({
				amount: payment.amount,
				currency: row.snapshot.currency,
				date: payment.date,
				key: key(row, payment.id),
			})),
		),
		{ days: 10, ratio: 0.02 },
	);
	const others = rows.map(row => ({ loan: row.snapshot, row }));
	return rows.map(row => {
		const remote = row.snapshot;
		const lender = lenders.get(row.connectionId) ?? { institutionId: null, name: "" };
		const pending = row.state === "PENDING";
		const { exact, similar } = pending
			? matchLocalLoans(remote, lender, locals)
			: { exact: [], similar: [] };
		const ported = row.loanId !== null && chained.has(row.loanId);
		const replaceable =
			row.state !== "IGNORED" && !ported && (row.reason === "ABANDONED" || remote.settledOn);
		const successor = replaceable ? suggestSuccessor(remote, others)?.row : undefined;
		return {
			candidateLoanIds: [...exact, ...similar].map(loan => loan.id),
			connectionId: row.connectionId,
			contractNumber: remote.contractNumber,
			currency: remote.currency,
			id: row.id,
			installmentAmount: installmentValue(remote),
			institutionId: lender.institutionId,
			kind: remote.kind,
			loanId: row.loanId,
			name: remote.name,
			outstandingBalance: remote.outstandingBalance,
			paidInstallments: remote.paidInstallments,
			payments: pendingPayments(row).map(payment => ({
				amount: payment.amount,
				candidates: expenses.get(key(row, payment.id))!.map(expense => ({
					amount: Number(expense.amount),
					date: expense.date.slice(0, 10),
					description: expense.description,
					id: expense.id,
				})),
				date: payment.date,
				id: payment.id,
			})),
			payroll: remote.payroll,
			ported,
			principal: remote.principal,
			reason: row.reason as LoanReason | null,
			remainingInstallments: remainingInstallments(remote),
			settledOn: remote.settledOn,
			startDate: remote.startDate,
			state: row.state as LoanState,
			/** Contract that probably replaced this one; `loanId` is null until it is imported. */
			successor: successor
				? {
						id: successor.id,
						loanId: successor.loanId,
						name: successor.snapshot.name,
						startDate: successor.snapshot.startDate,
					}
				: null,
			totalInstallments: remote.totalInstallments,
		};
	});
}
