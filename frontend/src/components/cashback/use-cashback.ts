import { useMutation, useQuery } from "@tanstack/react-query";
import {
	getCashbackRewards,
	patchCashbackRewardsById,
	postCashbackRewards,
	postCashbackRewardsByIdCancel,
	postCashbackRewardsByIdConfirm,
	postCashbackRewardsByIdReopen,
} from "@/lib/api";
import { queryKeys, useCacheIdentity } from "@/lib/query-cache";
import { useAuthStore } from "@/stores/auth";
import type { programBody } from "./program-input";

export type CashbackSource = { creditPurchaseId: string } | { transactionId: string };
export type CashbackReward = Awaited<ReturnType<typeof getCashbackRewards>>["data"][number];

/** Cashback needs a connected account: visitors have no institution rules, quotes or bank deposits to confirm it. */
export const useCashbackAvailable = () => useAuthStore(state => Boolean(state.user) && !state.isGuestMode);

/** Drafts waiting for confirmation, or every cashback of one purchase. */
export function useCashback(source?: CashbackSource) {
	const identity = useCacheIdentity();
	const available = useCashbackAvailable();
	return useQuery({
		enabled: available && identity !== null,
		queryFn: () => getCashbackRewards({ query: source ?? {} }).then(result => result.data),
		queryKey: [...queryKeys.transactions.all(identity!), "cashback", source ?? "pending"],
	});
}

const meta = { cacheOperations: ["transaction", "notification"] } as const;

export const useAddCashback = () =>
	useMutation({
		meta,
		mutationFn: ({
			program,
			source,
		}: {
			program: ReturnType<typeof programBody>;
			source: CashbackSource;
		}) => postCashbackRewards({ body: { ...program, ...source } }),
	});
export const useConfirmCashback = () =>
	useMutation({
		meta,
		mutationFn: ({ id, ...body }: { amount: string; date: string; id: string }) =>
			postCashbackRewardsByIdConfirm({ body, path: { id } }),
	});
export const usePostponeCashback = () =>
	useMutation({
		meta,
		mutationFn: ({ estimatedDate, id }: { estimatedDate: string; id: string }) =>
			patchCashbackRewardsById({ body: { estimatedDate }, path: { id } }),
	});
export const useCancelCashback = () =>
	useMutation({ meta, mutationFn: (id: string) => postCashbackRewardsByIdCancel({ path: { id } }) });
export const useReopenCashback = () =>
	useMutation({ meta, mutationFn: (id: string) => postCashbackRewardsByIdReopen({ path: { id } }) });
