import { useQuery } from "@tanstack/react-query";
import { writableRows } from "@/components/sharing";
import {
	Dialog,
	DialogBody,
	DialogContent,
	DialogDescription,
	DialogHeader,
	DialogTitle,
} from "@/components/ui/Dialog";
import type { AwaitingTransfer } from "@/lib/api";
import { dataService } from "@/lib/dataService";
import { compareFinancialAccountsByOptionLabel } from "@/lib/financial-account";
import { queryKeys, useCacheIdentity } from "@/lib/query-cache";
import { ContactTransferCard } from "./ContactTransferCard";

const accountTypes = new Set(["CASH", "CHECKING", "INVESTMENT", "SAVINGS"]);

export function ContactTransfersDialog({
	items,
	onOpenChange,
	open,
}: {
	items: AwaitingTransfer[];
	onOpenChange: (open: boolean) => void;
	open: boolean;
}) {
	const identity = useCacheIdentity();
	const accountsQuery = useQuery({
		enabled: open && identity !== null,
		queryFn: () => dataService.accounts.getAll(),
		queryKey: queryKeys.accounts.list(identity!),
	});
	const accounts = writableRows(accountsQuery.data ?? [])
		.filter(account => (account.access ?? "OWNER") === "OWNER" && accountTypes.has(account.type))
		.toSorted(compareFinancialAccountsByOptionLabel);
	return (
		<Dialog onOpenChange={onOpenChange} open={open}>
			<DialogContent className="sm:max-w-xl">
				<DialogHeader>
					<DialogTitle>Transferências de outras pessoas</DialogTitle>
					<DialogDescription>
						Diga em qual conta sua cada transferência aconteceu. Quem a registrou não vê a conta
						escolhida.
					</DialogDescription>
				</DialogHeader>
				<DialogBody>
					<ul className="grid min-w-0 gap-3">
						{items.map(item => (
							<ContactTransferCard
								accounts={accounts}
								accountsError={accountsQuery.isError}
								accountsLoading={accountsQuery.isPending}
								item={item}
								key={item.id}
								onRetryAccounts={() => void accountsQuery.refetch()}
							/>
						))}
					</ul>
				</DialogBody>
			</DialogContent>
		</Dialog>
	);
}
