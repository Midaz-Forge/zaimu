import { requireEditableOwner, requireVisibleOwner } from "~/modules/auth/ownership";
import { backfillLinkedLoan } from "~/modules/recurring/application/backfill-linked-loan";
import { setLoanRecurrence } from "./loan-recurrence";

/**
 * Links a loan the actor may edit to an income recurrence of the loan's owner, then posts the payments
 * the salary already covered unless declined. Returns how many were posted.
 */
export async function linkLoanRecurrence(
	actorId: string,
	loanId: string,
	recurrenceId: string | null,
	backfill = true,
) {
	const ownerId = await requireEditableOwner("Loan", loanId, actorId, "Empréstimo não encontrado");
	// A recipient can only pick among the owner's recurrences that are shared with them.
	if (recurrenceId && ownerId !== actorId)
		await requireVisibleOwner("Recurrence", recurrenceId, actorId, "Recorrência não encontrada");
	await setLoanRecurrence(ownerId, loanId, recurrenceId);
	return recurrenceId && backfill ? backfillLinkedLoan(ownerId, loanId) : 0;
}
