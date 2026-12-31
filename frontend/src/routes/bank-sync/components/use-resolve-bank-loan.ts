import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { bankSyncKeys } from "@/hooks/use-bank-sync";
import { invalidateCacheOperation, useCacheIdentity } from "@/lib/query-cache";
import { showToast } from "@/stores";

/** Runs one answer to a bank contract and refreshes it with the loans and balances it moved. */
export function useResolveBankLoan() {
	const client = useQueryClient();
	const identity = useCacheIdentity();
	const [pending, setPending] = useState(false);
	const run = async (operation: () => Promise<unknown>, success: string) => {
		setPending(true);
		try {
			await operation();
			showToast(success, "positive");
			await client.invalidateQueries({ queryKey: bankSyncKeys.loans(identity) });
			if (identity) await invalidateCacheOperation(client, identity, "loan");
			return true;
		} catch (error) {
			showToast(
				error instanceof Error ? error.message : "Não foi possível resolver o contrato",
				"negative",
			);
			return false;
		} finally {
			setPending(false);
		}
	};
	return { pending, run };
}
