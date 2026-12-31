import { LuChevronRight, LuLandmark } from "react-icons/lu";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { Chip } from "@/components/ui/Chip";
import type { BankSyncProvider, FinancialAccount } from "@/lib/api";
import { bankSyncStatusLabel } from "@/lib/bank-sync-status";
import { connectionHolderLabel, connectionSummary } from "./connection-identity";
import { connectionStatusTone } from "./connection-status";
import { ConnectionDetailsDialog } from "./ConnectionDetailsDialog";
import type { BankSyncConnectionSummary, PendingAuthorization } from "./types";

export function ConnectionCard({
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
	const lastUpdated = connection.bankUpdatedAt
		? new Date(connection.bankUpdatedAt).toLocaleString("pt-BR")
		: "Ainda não informada";

	return (
		<>
			<Card className="gap-0 rounded-2xl p-4 transition-all" size="sm" variant="glass">
				<div
					className="-m-4 flex cursor-pointer items-start gap-3 p-4"
					onClick={() => onOpenChange(true)}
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
							<p className="text-muted-foreground truncate text-xs tabular-nums">
								{connectionHolderLabel(connection)}
							</p>
							<p className="text-muted-foreground truncate text-xs">
								{connectionSummary(connection)}
							</p>
						</div>
						<div className="flex flex-wrap items-center gap-1.5">
							<Chip tone={connectionStatusTone(connection.status)}>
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
						aria-label="Abrir detalhes"
						className="shrink-0 cursor-pointer"
						onClick={event => {
							event.stopPropagation();
							onOpenChange(true);
						}}
						size="icon-sm"
						type="button"
						variant="outline"
					>
						<LuChevronRight />
					</Button>
				</div>
			</Card>
			<ConnectionDetailsDialog
				authorization={authorization}
				boundDestinations={boundDestinations}
				connection={connection}
				destinations={destinations}
				onCheckAuthorization={onCheckAuthorization}
				onOpenChange={onOpenChange}
				onReauthorized={onReauthorized}
				onSaved={onSaved}
				open={open}
				provider={provider}
				runErrors={runErrors}
			/>
		</>
	);
}
