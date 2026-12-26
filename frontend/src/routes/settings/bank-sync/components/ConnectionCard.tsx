import { useId, useState } from "react";
import { LuChevronDown, LuChevronUp, LuLandmark, LuTrash2 } from "react-icons/lu";
import { Button } from "@/components/ui/Button";
import { Callout } from "@/components/ui/Callout";
import { Card } from "@/components/ui/Card";
import { Chip } from "@/components/ui/Chip";
import { ConfirmActionButton } from "@/components/ui/ConfirmActionButton";
import { ScrollArea } from "@/components/ui/ScrollArea";
import { bankSyncApi, type BankSyncProvider, type FinancialAccount } from "@/lib/api";
import { bankSyncStatusLabel, isAuthorized, isPendingAuthorization } from "@/lib/bank-sync-status";
import { sortByLabel } from "@/lib/sort-by-label";
import { cn } from "@/lib/utils";
import { showToast } from "@/stores";
import { AccountBindingRow } from "./AccountBindingRow";
import { BankLoansSection } from "./BankLoansSection";
import { PendingAuthorizationNotice } from "./PendingAuthorizationNotice";
import { ReauthorizeConnection } from "./ReauthorizeConnection";
import { RefreshConnectionButton } from "./RefreshConnectionButton";
import type { BankSyncConnectionSummary, PendingAuthorization } from "./types";

/** Short digits that distinguish two connections to the same bank (e.g. PF vs PJ). */
export function connectionIdentifier(connection: BankSyncConnectionSummary): string | null {
	const bankAccount = connection.remoteAccounts.find(a => a.kind === "BANK" && a.accountNumber);
	if (bankAccount?.accountNumber) {
		return bankAccount.branchCode
			? `Ag ${bankAccount.branchCode} · Cc ${bankAccount.accountNumber}`
			: `Conta ${bankAccount.accountNumber}`;
	}
	const card = connection.remoteAccounts.find(a => a.lastFourDigits);
	if (card?.lastFourDigits) return `Cartão •••• ${card.lastFourDigits}`;
	const anyAccount = connection.remoteAccounts.find(a => a.accountNumber);
	if (anyAccount?.accountNumber) return `Conta ${anyAccount.accountNumber}`;
	if (connection.externalId) return `Autorização •••• ${connection.externalId.slice(-6)}`;
	return null;
}

function statusTone(status: string): "danger" | "positive" | "warning" {
	if (isAuthorized(status)) return "positive";
	if (isPendingAuthorization(status)) return "warning";
	return "danger";
}

export function ConnectionCard({
	authorization,
	boundDestinations,
	connection,
	destinations,
	onCheckAuthorization,
	onReauthorized,
	onSaved,
	provider,
	runErrors,
}: {
	authorization: PendingAuthorization | null;
	boundDestinations: Set<string | null>;
	connection: BankSyncConnectionSummary;
	destinations: FinancialAccount[];
	onCheckAuthorization: (connectionId: string) => Promise<void>;
	onReauthorized: (result: PendingAuthorization) => Promise<void>;
	onSaved: () => Promise<void>;
	provider: BankSyncProvider | undefined;
	runErrors: { connectionId?: string | null; message: string; remoteAccountId?: string | null }[];
}) {
	const [expanded, setExpanded] = useState(false);
	const [removing, setRemoving] = useState(false);
	const contentId = useId();
	const identifier = connectionIdentifier(connection);
	const lastUpdated = connection.bankUpdatedAt
		? new Date(connection.bankUpdatedAt).toLocaleString("pt-BR")
		: "Ainda não informada";
	const connectionErrors = runErrors.filter(
		error => error.connectionId === connection.id && !error.remoteAccountId,
	);

	return (
		<Card
			className={cn("gap-0 rounded-2xl p-4 transition-all", expanded && "sm:col-span-2 lg:col-span-3")}
			size="sm"
			variant="glass"
		>
			<div
				className="-m-4 flex cursor-pointer items-start gap-3 p-4"
				onClick={() => setExpanded(value => !value)}
			>
				{connection.logoUrl ? (
					<img
						alt=""
						className="size-9 shrink-0 rounded-lg object-contain"
						height={36}
						loading="lazy"
						src={connection.logoUrl}
						width={36}
					/>
				) : (
					<span className="bg-muted/40 text-muted-foreground flex size-9 shrink-0 items-center justify-center rounded-lg">
						<LuLandmark className="size-4" />
					</span>
				)}
				<div className="min-w-0 flex-1 space-y-1.5">
					<div className="min-w-0">
						<h3 className="truncate text-sm font-semibold">{connection.bankName}</h3>
						{identifier && (
							<p className="text-muted-foreground truncate text-xs tabular-nums">
								{identifier}
							</p>
						)}
					</div>
					<div className="flex flex-wrap items-center gap-1.5">
						<Chip tone={statusTone(connection.status)}>
							{bankSyncStatusLabel(connection.status)}
						</Chip>
					</div>
					<p className="text-muted-foreground text-xs leading-snug">
						Última atualização:
						<br />
						{lastUpdated}
					</p>
				</div>
				<Button
					aria-controls={contentId}
					aria-expanded={expanded}
					aria-label={expanded ? "Minimizar" : "Expandir"}
					className="shrink-0 cursor-pointer"
					onClick={event => {
						event.stopPropagation();
						setExpanded(value => !value);
					}}
					size="icon-sm"
					type="button"
					variant="outline"
				>
					{expanded ? <LuChevronUp /> : <LuChevronDown />}
				</Button>
			</div>

			{expanded && (
				<div className="mt-4 space-y-4 border-t border-white/8 pt-4" id={contentId}>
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

					<ScrollArea className="max-h-[min(28rem,55dvh)]">
						<div className="space-y-3 pr-3">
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
					</ScrollArea>
				</div>
			)}
		</Card>
	);
}
