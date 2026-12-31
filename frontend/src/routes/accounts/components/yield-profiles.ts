import { queryOptions } from "@tanstack/react-query";
import { getFinancialAccountsYieldProfileProposals, getFinancialAccountsYieldProfiles } from "@/lib/api";
import { type CacheIdentity, queryKeys } from "@/lib/query-cache";

export const yieldProfilesQuery = (identity: CacheIdentity) =>
	queryOptions({
		queryFn: () => getFinancialAccountsYieldProfiles().then(result => result.data),
		queryKey: [...queryKeys.accounts.all(identity), "yield-profiles"],
	});

export const yieldProfileProposalsQuery = (identity: CacheIdentity) =>
	queryOptions({
		queryFn: () => getFinancialAccountsYieldProfileProposals().then(result => result.data),
		queryKey: [...queryKeys.accounts.all(identity), "yield-profile-proposals"],
	});
