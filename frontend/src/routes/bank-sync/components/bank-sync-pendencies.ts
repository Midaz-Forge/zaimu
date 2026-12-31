import type { BankLoan } from "@/lib/api";
import { isAuthorized } from "@/lib/bank-sync-status";

export const loanAwaitsUser = (loan: Pick<BankLoan, "state" | "payments">) =>
	loan.state === "PENDING" || loan.payments.length > 0;

export const connectionAwaitsUser = (connection: { status: string }) => !isAuthorized(connection.status);

export interface SyncPendencySummary {
	/** Actionable entries shown in the pendencies dialog: reviews, loan contracts, connections, failures and stores. */
	total: number;
	reviews: { groups: number; records: number };
	loans: { contracts: number; payments: number };
	connections: number;
	errors: number;
	stores: number;
}

export function summarizeSyncPendencies(input: {
	reviews: readonly { count: number }[];
	loans: readonly Pick<BankLoan, "state" | "payments">[];
	connections: readonly { status: string }[];
	errors?: readonly unknown[];
	stores?: number;
}): SyncPendencySummary {
	const waitingLoans = input.loans.filter(loanAwaitsUser);
	const reviews = {
		groups: input.reviews.length,
		records: input.reviews.reduce((sum, review) => sum + review.count, 0),
	};
	const loans = {
		contracts: waitingLoans.length,
		payments: waitingLoans.reduce((sum, loan) => sum + loan.payments.length, 0),
	};
	const connections = input.connections.filter(connectionAwaitsUser).length;
	const errors = input.errors?.length ?? 0;
	const stores = input.stores ?? 0;
	return {
		connections,
		errors,
		loans,
		reviews,
		stores,
		total: reviews.groups + loans.contracts + connections + errors + stores,
	};
}

const count = (value: number, one: string, other: string) =>
	`${value.toLocaleString("pt-BR")} ${value === 1 ? one : other}`;

const runStatusLabels: Record<string, string> = {
	CANCELED: "Cancelada",
	COMPLETED: "Concluída",
	FAILED: "Falhou",
	QUEUED: "Na fila",
	RUNNING: "Em andamento",
};

export const syncRunStatusLabel = (status: string) => runStatusLabels[status] ?? status;

interface RunCounters {
	processed: number;
	imported: number;
	linked: number;
	pending: number;
}

/** Counters of one run, the ones that make up its processed total. */
export function syncRunCounters(run: RunCounters): string {
	const untouched = Math.max(0, run.processed - run.imported - run.linked - run.pending);
	return [
		count(run.processed, "registro consultado", "registros consultados"),
		count(run.imported, "importado", "importados"),
		count(run.linked, "vinculado", "vinculados"),
		count(run.pending, "pendência", "pendências"),
		count(untouched, "sem alteração", "sem alterações"),
	].join(" · ");
}

/** Compact run line for the summary card: only the counters that are not zero. */
export function syncRunCardSummary(run: RunCounters): string {
	const untouched = Math.max(0, run.processed - run.imported - run.linked - run.pending);
	const parts = [count(run.processed, "registro consultado", "registros consultados")];
	if (run.imported) parts.push(count(run.imported, "importado", "importados"));
	if (run.linked) parts.push(count(run.linked, "vinculado", "vinculados"));
	if (run.pending) parts.push(count(run.pending, "pendência", "pendências"));
	if (untouched) parts.push(count(untouched, "sem alteração", "sem alterações"));
	return parts.join(" · ");
}

/** Short breakdown of what is pending, one phrase per non-empty category. */
export function syncPendencyBreakdown(summary: SyncPendencySummary): string[] {
	const parts: string[] = [];
	if (summary.reviews.groups)
		parts.push(
			`${count(summary.reviews.groups, "revisão", "revisões")}${
				summary.reviews.records ? ` (${count(summary.reviews.records, "registro", "registros")})` : ""
			}`,
		);
	if (summary.loans.contracts)
		parts.push(
			`${count(summary.loans.contracts, "contrato", "contratos")} de empréstimo${
				summary.loans.payments
					? ` (${count(summary.loans.payments, "pagamento", "pagamentos")} sem saída)`
					: ""
			}`,
		);
	if (summary.connections)
		parts.push(`${count(summary.connections, "conexão", "conexões")} com autorização pendente`);
	if (summary.errors) parts.push(`${count(summary.errors, "falha", "falhas")} na última busca`);
	if (summary.stores) parts.push(`${count(summary.stores, "loja", "lojas")} sem identificação`);
	return parts;
}
