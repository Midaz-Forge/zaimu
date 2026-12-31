import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { LuArrowLeftRight, LuLandmark } from "react-icons/lu";
import { ActionNotice, UnavailableNotice } from "@/components/ui/ActionNotice";
import { Button } from "@/components/ui/Button";
import { dataService } from "@/lib/dataService";
import { queryKeys, useCacheIdentity } from "@/lib/query-cache";
import { isQueryUnavailable } from "@/lib/query-unavailable";
import { useAuthStore } from "@/stores/auth";
import { ContactTransfersDialog } from "./ContactTransfersDialog";

/** Transfers other people registered with the user that still have no account, until chosen or found by the bank sync. */
export function PendingContactTransfers() {
	const identity = useCacheIdentity();
	const authenticated = useAuthStore(state => state.isAuthenticated);
	const [open, setOpen] = useState(false);
	const transfers = useQuery({
		enabled: authenticated && identity !== null,
		queryFn: () => dataService.transactions.getContactTransfers(),
		queryKey: [...queryKeys.transactions.all(identity!), "contact-transfers"],
	});
	if (isQueryUnavailable(transfers))
		return (
			<UnavailableNotice
				description="Não foi possível verificar transferências de outras pessoas."
				onRetry={() => transfers.refetch()}
				pending={transfers.isFetching}
				title="Transferências indisponíveis"
			/>
		);
	const items = transfers.data ?? [];
	if (!items.length) return null;
	const names = [...new Set(items.map(item => item.personName || "Outra pessoa"))];
	return (
		<>
			<ActionNotice
				action={
					<Button className="cursor-pointer" onClick={() => setOpen(true)} variant="outline">
						<LuLandmark /> Associar
					</Button>
				}
				description={`${items.length} ${items.length === 1 ? "transferência" : "transferências"} com ${names.length > 2 ? `${names.length} pessoas` : names.join(" e ")}`}
				icon={<LuArrowLeftRight aria-hidden="true" />}
				title="Escolha a conta"
				tone="primary"
			/>
			<ContactTransfersDialog items={items} onOpenChange={setOpen} open={open} />
		</>
	);
}
