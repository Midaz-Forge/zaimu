import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { dataService } from "@/lib/dataService";
import { compareFinancialAccountsByDisplayName } from "@/lib/financial-account";
import { lenderRequiresOwnAccount, loanPaymentAccounts } from "@/lib/loan-payment-accounts";
import { queryKeys, useCacheIdentity } from "@/lib/query-cache";

/** Accounts a loan of this lender can be paid from; ownership is narrowed by the caller. */
export function useLoanPaymentAccounts(institutionId: string | null | undefined) {
	const identity = useCacheIdentity();
	const accounts = useQuery({
		enabled: !!identity,
		queryFn: () => dataService.accounts.getAll(),
		queryKey: queryKeys.accounts.list(identity!),
	});
	const institutions = useQuery({
		enabled: !!identity,
		queryFn: () => dataService.financialInstitutions.getAll(),
		queryKey: ["identity", identity, "loan-institutions"],
	});
	const lender = institutions.data?.find(row => row.id === institutionId);
	const rows = useMemo(
		() =>
			loanPaymentAccounts(accounts.data ?? [], institutionId, lender).toSorted(
				compareFinancialAccountsByDisplayName,
			),
		[accounts.data, institutionId, lender],
	);
	return {
		isError: accounts.isError || institutions.isError,
		isPending: accounts.isPending || institutions.isPending,
		/** Lender name when only its own accounts are accepted. */
		onlyAt: lender && lenderRequiresOwnAccount(lender) ? lender.name : null,
		refetch: () => Promise.all([accounts.refetch(), institutions.refetch()]),
		rows,
	};
}
export type LoanPaymentAccounts = ReturnType<typeof useLoanPaymentAccounts>;
