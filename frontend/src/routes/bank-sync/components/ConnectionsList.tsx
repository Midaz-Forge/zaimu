import { useQuery } from "@tanstack/react-query";
import { Skeleton } from "@/components/ui/Skeleton";
import { useBankSyncStatus } from "@/hooks/use-bank-sync";
import { useUrlModalSelection } from "@/hooks/use-url-modal-selection";
import type { BankSyncProvider } from "@/lib/api";
import { dataService } from "@/lib/dataService";
import { queryKeys, useCacheIdentity } from "@/lib/query-cache";
import { sortByLabel } from "@/lib/sort-by-label";
import { ConnectionCard } from "./ConnectionCard";
import type { BankSyncConnectionSummary, PendingAuthorization } from "./types";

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
	const [selectedId, setSelectedId] = useUrlModalSelection("connection");
	const accounts = useQuery({
		enabled: Boolean(identity),
		queryFn: dataService.accounts.getAllIncludingHidden,
		queryKey: [...queryKeys.accounts.list(identity!), "including-hidden"],
	});
	const runErrors = useBankSyncStatus(true).data?.run?.errors ?? [];
	const boundDestinations = new Set(
		connections.flatMap(c => c.bindings.map(b => b.creditCardId ?? b.financialAccountId)),
	);
	if (accounts.isPending)
		return (
			<div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
				<Skeleton className="h-32 rounded-2xl" />
				<Skeleton className="h-32 rounded-2xl" />
				<Skeleton className="h-32 rounded-2xl" />
			</div>
		);
	if (accounts.isError)
		return <p role="alert">Não foi possível carregar destinos locais: {accounts.error.message}</p>;
	return (
		<div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
			{sortByLabel(connections, connection => connection.bankName).map(connection => (
				<ConnectionCard
					authorization={authorization}
					boundDestinations={boundDestinations}
					connection={connection}
					destinations={accounts.data ?? []}
					key={connection.id}
					onCheckAuthorization={onCheckAuthorization}
					onOpenChange={open => setSelectedId(open ? connection.id : null)}
					onReauthorized={onReauthorized}
					onSaved={onSaved}
					open={selectedId === connection.id}
					provider={providers.find(provider => provider.id === connection.provider)}
					runErrors={runErrors}
				/>
			))}
		</div>
	);
}
