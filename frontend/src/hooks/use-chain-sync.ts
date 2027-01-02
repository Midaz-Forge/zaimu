import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
	deleteChainSyncAddressesById,
	getChainSync,
	type GetChainSyncResponse,
	postChainSyncAddresses,
	postChainSyncRecordsByIdResolve,
	postChainSyncSync,
	postChainSyncTokens,
} from "@/lib/api";
import { mutationCacheMeta } from "@/lib/mutation-cache";
import { useCacheIdentity } from "@/lib/query-cache";
import { isRealtimeConnected } from "@/lib/realtime";
import { showToast, useAuthStore } from "@/stores";
import { useCurrencyStore } from "@/stores/currency";

export type ChainAddress = GetChainSyncResponse["addresses"][number];
export type ChainToken = GetChainSyncResponse["tokens"][number];
export type ChainDuplicate = GetChainSyncResponse["duplicates"][number];

export const isSyncing = (address: Pick<ChainAddress, "status">) =>
	address.status === "QUEUED" || address.status === "RUNNING";

/** Linked addresses and what their sync needs from the user. One request serves every account card. */
export function useChainSync() {
	const identity = useCacheIdentity();
	const enabled = useAuthStore(state => state.isAuthenticated && !state.isGuestMode);
	return useQuery({
		enabled: enabled && Boolean(identity),
		queryFn: () => getChainSync({}).then(result => result.data),
		queryKey: ["identity", identity, "chain-sync"],
		// The worker pushes the end of each run; polling only covers a stream that is down.
		refetchInterval: query =>
			query.state.data?.addresses.some(isSyncing) ? (isRealtimeConnected() ? 20_000 : 4_000) : false,
	});
}

const onError = (error: Error) => showToast(error.message, "negative");

export function useChainSyncActions() {
	const queryClient = useQueryClient();
	const meta = mutationCacheMeta("chainSync");
	const ledgerMeta = mutationCacheMeta("chainSync", "transaction");
	return {
		add: useMutation({
			meta,
			mutationFn: (body: Parameters<typeof postChainSyncAddresses>[0]["body"]) =>
				postChainSyncAddresses({ body }),
			onError,
			onSuccess: () => showToast("Endereço vinculado. O histórico está sendo importado.", "positive"),
		}),
		decide: useMutation({
			meta: ledgerMeta,
			mutationFn: (body: Parameters<typeof postChainSyncTokens>[0]["body"]) =>
				postChainSyncTokens({ body }),
			onError,
			onSuccess: async (_result, body) => {
				if (body.newAsset) {
					await Promise.all([
						useCurrencyStore.getState().refreshCryptoAssets(),
						queryClient.invalidateQueries({ queryKey: ["admin-crypto-assets"] }),
					]);
					showToast("Criptomoeda criada e movimentações lançadas.", "positive");
					return;
				}
				showToast(body.assetCode ? "Movimentações lançadas." : "Token ignorado.", "positive");
			},
		}),
		remove: useMutation({
			meta,
			mutationFn: (id: string) => deleteChainSyncAddressesById({ path: { id } }),
			onError,
			onSuccess: () => showToast("Endereço removido. Os lançamentos foram mantidos.", "positive"),
		}),
		removeAll: useMutation({
			meta,
			mutationFn: (ids: string[]) =>
				Promise.all(ids.map(id => deleteChainSyncAddressesById({ path: { id } }))),
			onError,
			onSuccess: () => showToast("Endereço removido. Os lançamentos foram mantidos.", "positive"),
		}),
		resolve: useMutation({
			meta: ledgerMeta,
			mutationFn: ({ action, id }: { action: "LINK" | "POST"; id: string }) =>
				postChainSyncRecordsByIdResolve({ body: { action }, path: { id } }),
			onError,
			onSuccess: () => showToast("Movimentação resolvida.", "positive"),
		}),
		sync: useMutation({
			meta,
			mutationFn: (financialAccountId: string) => postChainSyncSync({ body: { financialAccountId } }),
			onError,
			onSuccess: ({ data }) =>
				showToast(
					data.queued ? "Sincronização iniciada." : "Os endereços já estão atualizados.",
					"info",
				),
		}),
	};
}
