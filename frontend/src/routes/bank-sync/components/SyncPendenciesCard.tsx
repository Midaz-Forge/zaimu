import { useState } from "react";
import { LuChevronRight, LuRefreshCw, LuX } from "react-icons/lu";
import { ActionGroup } from "@/components/ui/ActionGroup";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { Chip } from "@/components/ui/Chip";
import { Skeleton } from "@/components/ui/Skeleton";
import { FillLoader } from "@/components/ui/ZaimuLoader";
import { useBankLoans, useBankSyncStatus, useMissingStores } from "@/hooks/use-bank-sync";
import { useUrlModalSelection } from "@/hooks/use-url-modal-selection";
import { bankSyncApi, type BankSyncProvider } from "@/lib/api";
import { showToast } from "@/stores";
import {
	summarizeSyncPendencies,
	syncPendencyBreakdown,
	syncRunCardSummary,
	syncRunStatusLabel,
} from "./bank-sync-pendencies";
import { SyncPendenciesDialog } from "./SyncPendenciesDialog";
import type { BankSyncConnectionSummary, PendingAuthorization } from "./types";

/** Summary card of every sync item waiting on the user; opens the pendencies dialog. */
export function SyncPendenciesCard({
	authorization,
	connections,
	onChanged,
	onCheckAuthorization,
	onReauthorized,
	providers,
}: {
	authorization: PendingAuthorization | null;
	connections: BankSyncConnectionSummary[];
	onChanged: () => Promise<void>;
	onCheckAuthorization: (connectionId: string) => Promise<void>;
	onReauthorized: (result: PendingAuthorization) => Promise<void>;
	providers: BankSyncProvider[];
}) {
	const status = useBankSyncStatus(true);
	const loans = useBankLoans();
	const stores = useMissingStores();
	const [selected, setSelected] = useUrlModalSelection("pendencies");
	const [starting, setStarting] = useState(false);
	const [canceling, setCanceling] = useState(false);
	if (status.isPending || loans.isPending || stores.isPending)
		return (
			<Card className="rounded-2xl p-4" size="sm" variant="glass">
				<Skeleton className="h-20" />
			</Card>
		);
	const error = status.isError
		? status.error
		: loans.isError
			? loans.error
			: stores.isError
				? stores.error
				: null;
	if (error)
		return (
			<Card className="gap-3 rounded-2xl p-4" size="sm" variant="glass">
				<p className="text-destructive text-sm" role="alert">
					{error.message}
				</p>
				<ActionGroup>
					<Button
						onClick={() =>
							void Promise.all([status.refetch(), loans.refetch(), stores.refetch()])
						}
						size="sm"
						variant="outline"
					>
						Tentar novamente
					</Button>
				</ActionGroup>
			</Card>
		);
	const run = status.data?.run;
	const storeGroups = stores.data?.groups;
	const missingStores = Array.isArray(storeGroups) ? storeGroups.length : 0;
	const summary = summarizeSyncPendencies({
		connections,
		errors: run?.errors ?? [],
		loans: loans.data ?? [],
		reviews: status.data?.reviews ?? [],
		stores: missingStores,
	});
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
	const breakdown = syncPendencyBreakdown(summary);
	return (
		<>
			<Card className="gap-0 rounded-2xl p-4" size="sm" variant="glass">
				<div className="-m-4 flex flex-col gap-3 p-4 sm:flex-row sm:flex-wrap sm:items-start">
					<button
						aria-label="Ver pendências da sincronização"
						className="flex min-w-0 flex-1 cursor-pointer items-start gap-3 text-left"
						onClick={() => setSelected("1")}
						type="button"
					>
						<span className="min-w-0 flex-1 space-y-2">
							<span className="flex flex-wrap items-center gap-2">
								<Chip tone={summary.total ? "warning" : "positive"}>
									{summary.total === 0
										? "Tudo em dia"
										: `${summary.total.toLocaleString("pt-BR")} ${summary.total === 1 ? "pendência" : "pendências"}`}
								</Chip>
								{active && <Chip tone="accent">Sincronizando</Chip>}
							</span>
							<span className="block text-sm">
								{breakdown.length
									? breakdown.join(" · ")
									: "Nenhuma pendência aguardando você."}
							</span>
							<span className="text-muted-foreground block text-xs">
								{run
									? `Última busca: ${syncRunStatusLabel(run.status)} · ${syncRunCardSummary(run)}`
									: "Nenhuma busca realizada ainda."}
							</span>
						</span>
						<LuChevronRight
							aria-hidden="true"
							className="text-muted-foreground mt-0.5 size-4 shrink-0"
						/>
					</button>
					<ActionGroup className="shrink-0 max-sm:w-full">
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
				</div>
				{running && (
					<div className="flex flex-col items-center gap-3 border-t pt-4">
						<FillLoader label="Sincronizando contas" />
						<p className="text-muted-foreground m-0 text-sm">
							Pode continuar usando o aplicativo.
						</p>
					</div>
				)}
			</Card>
			<SyncPendenciesDialog
				authorization={authorization}
				connections={connections}
				loans={loans.data ?? []}
				missingStores={missingStores}
				onChanged={onChanged}
				onCheckAuthorization={onCheckAuthorization}
				onOpenChange={next => setSelected(next ? "1" : null)}
				onReauthorized={onReauthorized}
				open={selected === "1"}
				providers={providers}
				refreshStatus={status.refetch}
				reviews={status.data?.reviews ?? []}
				run={run ?? null}
				summary={summary}
			/>
		</>
	);
}
