import { useState } from "react";
import { LuLandmark, LuTrash2 } from "react-icons/lu";
import { Callout } from "@/components/ui/Callout";
import { Chip } from "@/components/ui/Chip";
import { ConfirmActionButton } from "@/components/ui/ConfirmActionButton";
import { Dialog, DialogBody } from "@/components/ui/Dialog";
import { glassDialogBody, GlassDialogContent, GlassDialogHeader } from "@/components/ui/GlassDialog";
import { bankSyncApi, type BankSyncProvider, type FinancialAccount } from "@/lib/api";
import { bankSyncStatusLabel, isAuthorized, isPendingAuthorization } from "@/lib/bank-sync-status";
import { sortByLabel } from "@/lib/sort-by-label";
import { cn } from "@/lib/utils";
import { showToast } from "@/stores";
import { AccountBindingRow } from "./AccountBindingRow";
import { BankLoansSection } from "./BankLoansSection";
import { connectionHolderLabel, connectionSummary } from "./connection-identity";
import { connectionStatusTone } from "./connection-status";
import { PendingAuthorizationNotice } from "./PendingAuthorizationNotice";
import { ReauthorizeConnection } from "./ReauthorizeConnection";
import { RefreshConnectionButton } from "./RefreshConnectionButton";
import type { BankSyncConnectionSummary, PendingAuthorization } from "./types";

/** Details, bindings and loans of one bank connection, in a scrollable dialog. */
export function ConnectionDetailsDialog({
	authorization,
	boundDestinations,
	connection,
	destinations,
	onCheckAuthorization,
	onOpenChange,
	onReauthorized,
	onSaved,
	open,
	provider,
	runErrors,
}: {
	authorization: PendingAuthorization | null;
	boundDestinations: Set<string | null>;
	connection: BankSyncConnectionSummary;
	destinations: FinancialAccount[];
	onCheckAuthorization: (connectionId: string) => Promise<void>;
	onOpenChange: (open: boolean) => void;
	onReauthorized: (result: PendingAuthorization) => Promise<void>;
	onSaved: () => Promise<void>;
	open: boolean;
	provider: BankSyncProvider | undefined;
	runErrors: { connectionId?: string | null; message: string; remoteAccountId?: string | null }[];
}) {
	const [removing, setRemoving] = useState(false);
	const lastUpdated = connection.bankUpdatedAt
		? new Date(connection.bankUpdatedAt).toLocaleString("pt-BR")
		: "Ainda não informada";
	const connectionErrors = runErrors.filter(
		error => error.connectionId === connection.id && !error.remoteAccountId,
	);
	return (
		<Dialog
			modal
			onOpenChange={onOpenChange}
			open={open}
			url={{ parameter: "connection", value: connection.id }}
		>
			<GlassDialogContent className="flex max-h-[calc(100dvh-4rem)] flex-col" width={640}>
				<GlassDialogHeader
					badge={
						<Chip tone={connectionStatusTone(connection.status)}>
							{bankSyncStatusLabel(connection.status)}
						</Chip>
					}
					description={
						<>
							{connectionHolderLabel(connection)} · {connectionSummary(connection)}
							<span className="mt-1 block">Última atualização: {lastUpdated}</span>
						</>
					}
					icon={
						connection.logoUrl ? (
							<img
								alt=""
								className="size-full object-contain"
								height={42}
								loading="lazy"
								src={connection.logoUrl}
								width={42}
							/>
						) : (
							<LuLandmark className="size-[18px]" />
						)
					}
					title={connection.bankName}
				/>
				<DialogBody className="m-0 min-h-0 flex-1">
					<div className={cn(glassDialogBody, "gap-4")}>
						<div className="flex justify-end">
							<ConfirmActionButton
								confirmation="Remover conexão e vínculos? Histórico será preservado."
								confirmChildren={
									<>
										<LuTrash2 />
										Confirmar
									</>
								}
								disabled={removing}
								onConfirm={async () => {
									setRemoving(true);
									try {
										await bankSyncApi.disconnect(connection.id);
										onOpenChange(false);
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
										setRemoving(false);
									}
								}}
								size="sm"
								variant="outline"
							>
								<LuTrash2 />
								Remover conexão
							</ConfirmActionButton>
						</div>

						{connectionErrors.map((error, i) => (
							<Callout key={i} role="alert">
								{error.message}
							</Callout>
						))}

						{!isAuthorized(connection.status) && (
							<ReauthorizeConnection
								connection={connection}
								onReauthorized={onReauthorized}
								provider={provider}
							/>
						)}

						<div className="space-y-3">
							{isPendingAuthorization(connection.status) ? (
								<PendingAuthorizationNotice
									authorization={
										authorization?.connectionId === connection.id ? authorization : null
									}
									onCheck={() => onCheckAuthorization(connection.id)}
								/>
							) : connection.remoteAccounts.length ? (
								sortByLabel(connection.remoteAccounts, account => account.name).map(
									account => (
										<AccountBindingRow
											account={account}
											boundDestinations={boundDestinations}
											connection={connection}
											destinations={destinations}
											errors={runErrors
												.filter(
													error =>
														error.connectionId === connection.id &&
														error.remoteAccountId === account.id,
												)
												.map(error => error.message)}
											key={`${account.id}:${JSON.stringify(
												connection.bindings.find(
													b => b.remoteAccountId === account.id,
												),
											)}`}
											onSaved={onSaved}
										/>
									),
								)
							) : (
								<div className="space-y-3">
									<p className="text-sm">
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
						</div>
					</div>
				</DialogBody>
			</GlassDialogContent>
		</Dialog>
	);
}
