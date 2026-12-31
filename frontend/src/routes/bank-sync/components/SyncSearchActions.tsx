import { useState } from "react";
import { LuRefreshCw, LuX } from "react-icons/lu";
import { ActionGroup } from "@/components/ui/ActionGroup";
import { Button } from "@/components/ui/Button";
import { useBankSyncStatus } from "@/hooks/use-bank-sync";
import { bankSyncApi } from "@/lib/api";
import { showToast } from "@/stores";

/** Search actions shown in the screen header: start an incremental or full search, or cancel a running one. */
export function SyncSearchActions() {
	const status = useBankSyncStatus(true);
	const [starting, setStarting] = useState(false);
	const [canceling, setCanceling] = useState(false);
	const run = status.data?.run;
	const active = ["QUEUED", "RUNNING"].includes(run?.status ?? "");
	const running = starting || active;
	const start = async (full: boolean) => {
		setStarting(true);
		try {
			const result = await bankSyncApi.sync(true, full);
			await status.refetch();
			if (!result.runId) showToast("Vincule pelo menos uma conta ativa para buscar.", "info");
		} catch (error) {
			showToast(error instanceof Error ? error.message : "Não foi possível iniciar busca", "negative");
		} finally {
			setStarting(false);
		}
	};
	const cancel = async () => {
		setCanceling(true);
		try {
			const { success } = await bankSyncApi.cancelSync();
			await status.refetch();
			showToast(success ? "Busca cancelada." : "A busca já tinha terminado.", "info");
		} catch (error) {
			showToast(
				error instanceof Error ? error.message : "Não foi possível cancelar a busca",
				"negative",
			);
		} finally {
			setCanceling(false);
		}
	};
	return (
		<ActionGroup>
			{running ? (
				// The run only exists once the start request answers.
				<Button disabled={canceling || !active} onClick={cancel} variant="outline">
					<LuX />
					{canceling ? "Cancelando..." : "Cancelar busca"}
				</Button>
			) : (
				<>
					<Button onClick={() => start(true)} variant="outline">
						<LuRefreshCw />
						Reconsultar tudo
					</Button>
					<Button onClick={() => start(false)} variant="outline">
						<LuRefreshCw />
						Buscar agora
					</Button>
				</>
			)}
		</ActionGroup>
	);
}
