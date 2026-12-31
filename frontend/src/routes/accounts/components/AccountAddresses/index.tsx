import { useState } from "react";
import { LuWallet } from "react-icons/lu";
import { NetworkIcon, useNetworks } from "@/components/network-suggestions";
import { Button } from "@/components/ui/Button";
import { Chip } from "@/components/ui/Chip";
import { useChainSync } from "@/hooks/use-chain-sync";
import type { FinancialAccount } from "@/lib/api";
import { shortAddress } from "@/lib/short-address";
import { AccountAddressesDialog } from "./AccountAddressesDialog";
import { reviewsOf } from "./reviews-of";

const MAX_ICONS = 4;

/** Addresses and pending reviews of one crypto account, once the chain sync has settled. */
function useAccountAddressData(account: FinancialAccount) {
	const sync = useChainSync();
	if (!sync.data) return undefined;
	return {
		addresses: sync.data.addresses.filter(row => row.financialAccountId === account.id),
		reviews: reviewsOf(sync.data, account.id),
	};
}

/** Public addresses of a crypto account: the networks at a glance, everything else in the dialog. */
export function AccountAddresses({ account }: { account: FinancialAccount }) {
	const [open, setOpen] = useState(false);
	const networks = useNetworks().data;
	const data = useAccountAddressData(account);
	if (!data) return null;
	const { addresses, reviews } = data;
	const pending = reviews.duplicates.length + reviews.tokens.length;
	const distinct = new Set(addresses.map(row => row.address)).size;
	return (
		<div className="flex max-w-full flex-wrap items-center gap-1.5">
			<Button
				aria-label={addresses.length ? "Endereços da conta" : undefined}
				className="h-7 max-w-full self-start rounded-full px-2.5 text-[12px]"
				onClick={() => setOpen(true)}
				size="sm"
				variant="outline"
			>
				{addresses.length ? (
					<>
						<span className="flex -space-x-1.5">
							{addresses.slice(0, MAX_ICONS).map(row => (
								<NetworkIcon
									iconUrl={networks?.find(network => network.id === row.networkId)?.iconUrl}
									key={row.id}
								/>
							))}
						</span>
						<span className="truncate tabular-nums">
							{distinct === 1 ? shortAddress(addresses[0]!.address) : `${distinct} endereços`}
						</span>
					</>
				) : (
					<>
						<LuWallet aria-hidden="true" /> Vincular endereço
					</>
				)}
			</Button>
			{pending > 0 && <Chip tone="warning">{pending} a revisar</Chip>}
			<AccountAddressesDialog
				account={account}
				addresses={addresses}
				onOpenChange={setOpen}
				open={open}
				reviews={reviews}
			/>
		</div>
	);
}

/** The addresses dialog alone, for entry points that open it from a menu instead of the card button. */
export function AccountAddressesDialogHost({
	account,
	onOpenChange,
	open,
}: {
	account: FinancialAccount;
	onOpenChange: (open: boolean) => void;
	open: boolean;
}) {
	const data = useAccountAddressData(account);
	if (!data) return null;
	return (
		<AccountAddressesDialog
			account={account}
			addresses={data.addresses}
			onOpenChange={onOpenChange}
			open={open}
			reviews={data.reviews}
		/>
	);
}
