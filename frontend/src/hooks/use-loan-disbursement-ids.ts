import { useQuery } from "@tanstack/react-query";
import { standingLoanReceipts } from "@zaimu/finance/loan-contract";
import type { Loan } from "@/lib/api";
import { dataService } from "@/lib/dataService";
import { queryKeys, useCacheIdentity } from "@/lib/query-cache";

const none: ReadonlySet<string> = new Set();

function useLoanTransactionIds(select: (loans: Loan[]) => ReadonlySet<string>) {
	const identity = useCacheIdentity();
	const { data } = useQuery({
		enabled: identity !== null,
		queryFn: () => dataService.loans.getAll(),
		queryKey: queryKeys.loans.list(identity!),
		select,
	});
	return data ?? none;
}

const disbursements = (loans: Loan[]) =>
	new Set(loans.flatMap(loan => loan.contractBook?.disbursementTransactionId ?? []));
const payments = (loans: Loan[]) =>
	new Set(
		loans.flatMap(loan =>
			loan.contractBook
				? standingLoanReceipts(loan.contractBook).flatMap(receipt => receipt.transactionId ?? [])
				: [],
		),
	);

/** Ids of the transactions that are a loan's disbursement credit: the contract owns their value, date, account and fees. */
export const useLoanDisbursementIds = () => useLoanTransactionIds(disbursements);

/** Ids of the expenses that pay a loan: deleting one deletes the payment. */
export const useLoanPaymentTransactionIds = () => useLoanTransactionIds(payments);
