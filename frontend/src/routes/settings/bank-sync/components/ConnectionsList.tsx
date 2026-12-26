import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { LuTrash2 } from "react-icons/lu";
import { Callout } from "@/components/ui/Callout";
import { CollapsibleListingSection } from "@/components/ui/CollapsibleListingSection";
import { ConfirmActionButton } from "@/components/ui/ConfirmActionButton";
import { Skeleton } from "@/components/ui/Skeleton";
import { useBankSyncStatus } from "@/hooks/use-bank-sync";
import { bankSyncApi, type BankSyncProvider } from "@/lib/api";
import { bankSyncStatusLabel, isAuthorized, isPendingAuthorization } from "@/lib/bank-sync-status";
import { dataService } from "@/lib/dataService";
import { queryKeys, useCacheIdentity } from "@/lib/query-cache";
import { sortByLabel } from "@/lib/sort-by-label";
import { showToast } from "@/stores";
import { AccountBindingRow } from "./AccountBindingRow";
import { BankLoansSection } from "./BankLoansSection";
import { PendingAuthorizationNotice } from "./PendingAuthorizationNotice";
import { ReauthorizeConnection } from "./ReauthorizeConnection";
import { RefreshConnectionButton } from "./RefreshConnectionButton";
import type { BankSyncConnectionSummary, PendingAuthorization } from "./types";

function connectionSummary(connection: BankSyncConnectionSummary, providers: BankSyncProvider[]) {
	const provider = providers.find(p => p.id === connection.provider);
	const label = provider?.name ?? connection.provider;
	const status = bankSyncStatusLabel(connection.status);
	const lastUpdated = connection.bankUpdatedAt
		? new Date(connection.bankUpdatedAt).toLocaleString("pt-BR")
		: "Ainda não informada";
	return {
		lastUpdated: `Última atualização bancária: ${lastUpdated}`,
		providerLabel: `${label} - ${status}`,
	};
}

export function ConnectionsList({
	authorization,
	connections,
	onCheckAuthorization,
	onReauthorized,
	onSaved,
	providers,
}: {
	authorization: PendingAuthorization | null;
	connections: BankSyncConnectionSummary[];
	onCheckAuthorization: (connectionId: string) => Promise<void>;
	onReauthorized: (result: PendingAuthorization) => Promise<void>;
	onSaved: () => Promise<void>;
	providers: BankSyncProvider[];
}) {
	const identity = useCacheIdentity();
	const accounts = useQuery({
		enabled: Boolean(identity),
		queryFn: dataService.accounts.getAllIncludingHidden,
		queryKey: [...queryKeys.accounts.list(identity!), "including-hidden"],
	});
	const runErrors = useBankSyncStatus(true).data?.run?.errors ?? [];
	const boundDestinations = new Set(
		connections.flatMap(c => c.bindings.map(b => b.creditCardId ?? b.financialAccountId)),
	);
	const [removing, setRemoving] = useState<Set<string>>(new Set());
	if (accounts.isPending)
		return (
			<div className="space-y-3">
				<Skeleton className="h-32" />
				<Skeleton className="h-32" />
			</div>
		);
	if (accounts.isError)
		return <p role="alert">Não foi possível carregar destinos locais: {accounts.error.message}</p>;
	return (
		<div className="space-y-4">
			{sortByLabel(connections, connection => connection.bankName).map(connection => {
				const { providerLabel, lastUpdated } = connectionSummary(connection, providers);
				return (
					<CollapsibleListingSection
						containedScroll
						description={providerLabel}
						key={connection.id}
						summary={lastUpdated}
						title={connection.bankName}
						toolbar={
							<ConfirmActionButton
								confirmation="Remover conexão e vínculos? Histórico será preservado."
								confirmChildren={
									<>
										<LuTrash2 />
										Confirmar
									</>
								}
								disabled={removing.has(connection.id)}
								onConfirm={async () => {
									setRemoving(ids => new Set(ids).add(connection.id));
									try {
										await bankSyncApi.disconnect(connection.id);
										showToast("Conexão removida", "positive");
										await onSaved();
									} catch (error) {
										showToast(
											error instanceof Error
												? error.message
												: "Não foi possível remover conexão",
											"negative",
										);
									} finally {
										setRemoving(ids => {
											const next = new Set(ids);
											next.delete(connection.id);
											return next;
										});
									}
								}}
								size="sm"
								variant="outline"
							>
								<LuTrash2 />
								Remover conexão
							</ConfirmActionButton>
						}
					>
						{connection.logoUrl ? (
							<img
								alt=""
								className="size-10 shrink-0 rounded-md object-contain"
								height={40}
								loading="lazy"
								src={connection.logoUrl}
								width={40}
							/>
						) : (
							<span className="bg-muted size-10 shrink-0 rounded-md" />
						)}
						{runErrors
							.filter(error => error.connectionId === connection.id && !error.remoteAccountId)
							.map((error, i) => (
								<Callout key={i} role="alert">
									{error.message}
								</Callout>
							))}
						{!isAuthorized(connection.status) && (
							<ReauthorizeConnection
								connection={connection}
								onReauthorized={onReauthorized}
								provider={providers.find(provider => provider.id === connection.provider)}
							/>
						)}
						{isPendingAuthorization(connection.status) ? (
							<PendingAuthorizationNotice
								authorization={
									authorization?.connectionId === connection.id ? authorization : null
								}
								onCheck={() => onCheckAuthorization(connection.id)}
							/>
						) : connection.remoteAccounts.length ? (
							sortByLabel(connection.remoteAccounts, account => account.name).map(account => (
								<AccountBindingRow
									account={account}
									boundDestinations={boundDestinations}
									connection={connection}
									destinations={accounts.data ?? []}
									errors={runErrors
										.filter(
											error =>
												error.connectionId === connection.id &&
												error.remoteAccountId === account.id,
										)
										.map(error => error.message)}
									key={`${account.id}:${JSON.stringify(
										connection.bindings.find(b => b.remoteAccountId === account.id),
									)}`}
									onSaved={onSaved}
								/>
							))
						) : (
							<div className="space-y-3">
								<p>
									Nenhuma conta recebida ainda. O banco pode levar alguns instantes para
									liberar os dados depois da autorização.
								</p>
								<RefreshConnectionButton
									label="Atualizar contas"
									onRefresh={() => onCheckAuthorization(connection.id)}
									pendingLabel="Atualizando..."
								/>
							</div>
						)}
						<BankLoansSection connectionId={connection.id} />
					</CollapsibleListingSection>
				);
			})}
		</div>
	);
}
