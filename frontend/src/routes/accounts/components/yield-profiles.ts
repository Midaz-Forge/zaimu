import { queryOptions } from "@tanstack/react-query";
import { getFinancialAccountsYieldProfiles } from "@/lib/api";
import { type CacheIdentity, queryKeys } from "@/lib/query-cache";

export const yieldProfilesQuery = (identity: CacheIdentity) =>
	queryOptions({
		queryFn: () => getFinancialAccountsYieldProfiles().then(result => result.data),
		queryKey: [...queryKeys.accounts.all(identity), "yield-profiles"],
	});
