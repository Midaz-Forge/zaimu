import { Link } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { LuFileCheck2, LuListChecks, LuStore } from "react-icons/lu";
import { CreditCardImportsReviewDialog } from "@/components/credit-card-imports/CreditCardImportsReviewDialog";
import { TransactionImportReviewDialog } from "@/components/transaction-imports/TransactionImportReviewDialog";
import { ActionGroup } from "@/components/ui/ActionGroup";
import { Button } from "@/components/ui/Button";
import { Callout } from "@/components/ui/Callout";
import { Chip } from "@/components/ui/Chip";
import { Dialog, DialogBody } from "@/components/ui/Dialog";
import { FormSection } from "@/components/ui/FormSection";
import { glassDialogBody, GlassDialogContent, GlassDialogHeader } from "@/components/ui/GlassDialog";
import type { BankLoan, BankSyncProvider, BankSyncStatus } from "@/lib/api";
import { bankSyncStatusLabel, isPendingAuthorization } from "@/lib/bank-sync-status";
import { formatLocalDate, formatLocalTime } from "@/lib/date";
import { sortByLabel } from "@/lib/sort-by-label";
import { cn } from "@/lib/utils";
import {
	connectionAwaitsUser,
	loanAwaitsUser,
	type SyncPendencySummary,
	syncRunStatusLabel,
} from "./bank-sync-pendencies";
import { BankLoanRow } from "./BankLoanRow";
import { connectionHolderLabel } from "./connection-identity";
import { connectionStatusTone } from "./connection-status";
import { PendingAuthorizationNotice } from "./PendingAuthorizationNotice";
import { ReauthorizeConnection } from "./ReauthorizeConnection";
import { SyncSearchActions } from "./SyncSearchActions";
import type { BankSyncConnectionSummary, PendingAuthorization } from "./types";

const plural = (value: number, one: string, other: string) =>
	`${value.toLocaleString("pt-BR")} ${value === 1 ? one : other}`;

const runSubtitle = (run: NonNullable<BankSyncStatus["run"]>) => {
	const status = syncRunStatusLabel(run.status);
	if (!run.finishedAt) return status;
	const time = formatLocalTime(run.finishedAt);
	return `${status} em ${formatLocalDate(run.finishedAt)}${time ? ` às ${time}` : ""}`;
};

/** Every sync item waiting on the user: import reviews, bank contracts and payments, connections and stores. */
export function SyncPendenciesDialog({
	authorization,
	connections,
	loans,
	missingStores,
	onCheckAuthorization,
	onChanged,
	onOpenChange,
	onReauthorized,
	open,
	providers,
	refreshStatus,
	reviews,
	run,
	summary,
}: {
	authorization: PendingAuthorization | null;
	connections: BankSyncConnectionSummary[];
	loans: BankLoan[];
	missingStores: number;
	onCheckAuthorization: (connectionId: string) => Promise<void>;
	onChanged: () => Promise<void>;
	onOpenChange: (open: boolean) => void;
	onReauthorized: (result: PendingAuthorization) => Promise<void>;
	open: boolean;
	providers: BankSyncProvider[];
	refreshStatus: () => Promise<unknown>;
	reviews: BankSyncStatus["reviews"];
	run: BankSyncStatus["run"];
	summary: SyncPendencySummary;
}) {
	const [review, setReview] = useState<{ id: string; kind: string } | null>(null);
	useEffect(() => {
		if (!open) setReview(null);
	}, [open]);
	const waitingLoans = loans
		.filter(loanAwaitsUser)
		.toSorted((a, b) => (b.startDate ?? "").localeCompare(a.startDate ?? ""));
	const loansByConnection = new Map<string | null, BankLoan[]>();
	for (const loan of waitingLoans) {
		const group = loansByConnection.get(loan.connectionId) ?? [];
		group.push(loan);
		loansByConnection.set(loan.connectionId, group);
	}
	const allLoansOf = (connectionId: string | null) =>
		loans.filter(loan => loan.connectionId === connectionId);
	const loanGroups = sortByLabel([...loansByConnection.entries()], ([connectionId]) =>
		connectionId ? (connections.find(connection => connection.id === connectionId)?.bankName ?? "") : "",
	);
	const pendingConnections = sortByLabel(
		connections.filter(connectionAwaitsUser),
		connection => connection.bankName,
	);
	const runErrors = run?.errors ?? [];
	const badge = summary.total === 0 ? "Tudo em dia" : plural(summary.total, "pendência", "pendências");
	const closeReview = () => {
		setReview(null);
		void refreshStatus();
		void onChanged();
	};
	return (
		<Dialog
			modal
			onOpenChange={next => {
				if (!next) setReview(null);
				onOpenChange(next);
			}}
			open={open}
			url={{ parameter: "pendencies", value: "1" }}
		>
			<GlassDialogContent className="flex max-h-[calc(100dvh-4rem)] flex-col" width={720}>
				<GlassDialogHeader
					badge={<Chip tone={summary.total ? "warning" : "positive"}>{badge}</Chip>}
					description="Tudo o que a sincronização aguarda de você."
					icon={<LuListChecks className="size-[18px]" />}
					title="Pendências da sincronização"
				/>
				<DialogBody className="m-0 min-h-0 flex-1">
					<div className={cn(glassDialogBody, "gap-4")}>
						<section className="space-y-3">
							<div className="flex flex-wrap items-start justify-between gap-3">
								<div>
									<h3 className="text-sm font-semibold">Última busca</h3>
									<p className="text-muted-foreground text-sm">
										{run ? runSubtitle(run) : "Nenhuma busca realizada ainda."}
									</p>
								</div>
								<SyncSearchActions />
							</div>
							{run && (
								<dl className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
									{[
										{ label: "Registros consultados", value: run.processed },
										{ label: "Importados", value: run.imported },
										{ label: "Vinculados", value: run.linked },
										{ label: "Pendências nesta busca", value: run.pending },
										{
											// Records already up to date: what makes the four counts add up to the consulted total.
											label: "Sem alterações",
											value: Math.max(
												0,
												run.processed - run.imported - run.linked - run.pending,
											),
										},
									].map(({ label, value }) => (
										<div
											className="bg-muted/30 rounded-lg border px-3 py-2.5 last:col-span-2 sm:last:col-span-1"
											key={label}
										>
											<dt className="text-muted-foreground text-xs">{label}</dt>
											<dd className="mt-1 text-lg font-semibold tabular-nums">
												{value.toLocaleString("pt-BR")}
											</dd>
										</div>
									))}
								</dl>
							)}
						</section>

						{missingStores > 0 && (
							<FormSection collapsible={false} title="Lojas não identificadas">
								<p className="text-muted-foreground text-sm">
									{plural(
										missingStores,
										"loja sem identificação",
										"lojas sem identificação",
									)}
								</p>
								<p className="text-muted-foreground text-sm">
									Dê uma loja às compras em que o banco não informou nenhuma e crie regras
									para as próximas.
								</p>
								<ActionGroup>
									<Button asChild size="sm" variant="outline">
										<Link to="/bank-sync/stores">
											<LuStore />
											Identificar lojas
										</Link>
									</Button>
								</ActionGroup>
							</FormSection>
						)}

						{summary.total === 0 && (
							<Callout tone="info">
								Nenhuma pendência agora. Tudo o que a sincronização trouxe já foi resolvido.
							</Callout>
						)}

						{reviews.length > 0 && (
							<FormSection
								defaultExpanded
								summary={`${plural(summary.reviews.groups, "revisão", "revisões")} · ${plural(summary.reviews.records, "registro", "registros")}`}
								title="Importações em revisão"
							>
								<div className="flex flex-col items-stretch gap-2">
									{reviews.map(item => (
										<Button
											className="h-auto min-h-9 justify-start py-2 text-left whitespace-normal"
											key={`${item.kind}:${item.name}`}
											onClick={() => {
												const [id] = item.importIds;
												if (!id) return;
												// One review per account limited to its bank sync batches, so discarding it
												// drops them all and leaves uploaded statements alone.
												setReview({
													id:
														item.kind === "TRANSACTION"
															? `bank-sync:${item.financialAccountId}`
															: id,
													kind: item.kind,
												});
											}}
											variant="outline"
										>
											<LuFileCheck2 className="shrink-0" />
											<span className="min-w-0">
												Revisar {item.kind === "PURCHASE" ? "cartão" : "conta"}{" "}
												{item.name} ({item.count}{" "}
												{item.count === 1 ? "registro" : "registros"}
												{item.kind === "TRANSACTION" && item.importIds.length > 1
													? `, ${item.importIds.length} importações`
													: ""}
												)
											</span>
										</Button>
									))}
								</div>
							</FormSection>
						)}

						{waitingLoans.length > 0 && (
							<FormSection
								defaultExpanded
								summary={`${plural(summary.loans.contracts, "contrato", "contratos")}${
									summary.loans.payments
										? ` · ${plural(summary.loans.payments, "pagamento", "pagamentos")} sem saída`
										: ""
								}`}
								title="Empréstimos e financiamentos"
							>
								{loanGroups.map(([connectionId, group]) => {
									const connection = connectionId
										? connections.find(item => item.id === connectionId)
										: undefined;
									const payments = group.reduce(
										(sum, loan) => sum + loan.payments.length,
										0,
									);
									return (
										<FormSection
											key={connectionId ?? "without-connection"}
											summary={`${plural(group.length, "contrato", "contratos")}${
												payments
													? ` · ${plural(payments, "pagamento", "pagamentos")} sem saída`
													: ""
											}`}
											title={connection?.bankName ?? "Outros contratos"}
										>
											{group.map(loan => (
												<BankLoanRow
													key={loan.id}
													loan={loan}
													loans={allLoansOf(connectionId)}
												/>
											))}
										</FormSection>
									);
								})}
							</FormSection>
						)}

						{pendingConnections.length > 0 && (
							<FormSection
								defaultExpanded
								summary={plural(
									summary.connections,
									"conexão com autorização pendente",
									"conexões com autorização pendente",
								)}
								title="Conexões"
							>
								<div className="space-y-3">
									{pendingConnections.map(connection => (
										<article
											className="space-y-3 rounded-lg border p-4"
											key={connection.id}
										>
											<div className="space-y-1">
												<p className="font-medium">{connection.bankName}</p>
												<p className="text-muted-foreground text-xs">
													{connectionHolderLabel(connection)}
												</p>
											</div>
											<Chip tone={connectionStatusTone(connection.status)}>
												{bankSyncStatusLabel(connection.status)}
											</Chip>
											{isPendingAuthorization(connection.status) ? (
												<PendingAuthorizationNotice
													authorization={
														authorization?.connectionId === connection.id
															? authorization
															: null
													}
													onCheck={() => onCheckAuthorization(connection.id)}
												/>
											) : (
												<ReauthorizeConnection
													connection={connection}
													onReauthorized={onReauthorized}
													provider={providers.find(
														provider => provider.id === connection.provider,
													)}
												/>
											)}
										</article>
									))}
								</div>
							</FormSection>
						)}

						{runErrors.length > 0 && (
							<FormSection
								defaultExpanded
								summary={plural(summary.errors, "falha", "falhas")}
								title="Falhas da última busca"
							>
								<ul className="space-y-2">
									{runErrors.map((error, index) => {
										const connection = connections.find(
											item => item.id === error.connectionId,
										);
										const account = connection?.remoteAccounts.find(
											item => item.id === error.remoteAccountId,
										);
										const source = [connection?.bankName, account?.name]
											.filter(Boolean)
											.join(" · ");
										return (
											<li
												key={`${error.connectionId}:${error.remoteAccountId ?? ""}:${index}`}
											>
												<Callout tone="danger">
													<span className="min-w-0">
														{source && (
															<strong className="block text-xs">
																{source}
															</strong>
														)}
														{error.message}
													</span>
												</Callout>
											</li>
										);
									})}
								</ul>
							</FormSection>
						)}
					</div>
				</DialogBody>
			</GlassDialogContent>
			<TransactionImportReviewDialog
				importId={review?.kind === "TRANSACTION" ? review.id : null}
				onOpenChange={next => {
					if (!next) closeReview();
				}}
				open={review?.kind === "TRANSACTION"}
			/>
			<CreditCardImportsReviewDialog
				bankSyncOnly
				importId={review?.kind === "PURCHASE" ? review.id : null}
				onOpenChange={next => {
					if (!next) closeReview();
				}}
				open={review?.kind === "PURCHASE"}
			/>
		</Dialog>
	);
}
