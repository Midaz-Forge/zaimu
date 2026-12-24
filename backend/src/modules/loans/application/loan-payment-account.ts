import { resolveAccountAsset } from "~/modules/accounts/application/account-assets";
import { assertBalanceAccountOwnership } from "~/modules/auth";
import { queryRaw } from "~/shared/infra/sql";

/** Account the loan is usually paid from. It only prefills payment forms; every payment still states its own account. */
export async function setLoanPaymentAccount(userId: string, loanId: string, accountId: string | null) {
	if (accountId) {
		await assertBalanceAccountOwnership(accountId, userId);
		await resolveAccountAsset(accountId, undefined, { fiatOnly: true, userId });
	}
	await queryRaw(
		'UPDATE "Loan" SET "paymentAccountId"=$1,"updatedAt"=now() WHERE "id"=$2 AND "userId"=$3',
		[accountId, loanId, userId],
	);
}

/** A renegotiated or ported contract keeps being paid from the account of the one it replaces. */
export async function inheritLoanPaymentAccount(userId: string, loanId: string, successorId: string) {
	await queryRaw(
		`UPDATE "Loan" successor SET "paymentAccountId"=source."paymentAccountId" FROM "Loan" source
 WHERE successor."id"=$1 AND source."id"=$2 AND successor."userId"=$3 AND source."userId"=$3`,
		[successorId, loanId, userId],
	);
}
