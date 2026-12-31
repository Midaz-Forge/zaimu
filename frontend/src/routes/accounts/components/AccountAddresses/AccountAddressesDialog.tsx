import { useState } from "react";
import { LuPlus, LuRefreshCw, LuWallet } from "react-icons/lu";
import { Button } from "@/components/ui/Button";
import { Dialog, DialogBody } from "@/components/ui/Dialog";
import {
	glassDialogBody,
	GlassDialogContent,
	GlassDialogFooter,
	GlassDialogHeader,
} from "@/components/ui/GlassDialog";
import { type ChainAddress, isSyncing, useChainSyncActions } from "@/hooks/use-chain-sync";
import type { FinancialAccount } from "@/lib/api";
import { getFinancialAccountDisplayName } from "@/lib/financial-account";
import { AddAddressForm } from "./AddAddressForm";
import { AddressGroupRow } from "./AddressGroupRow";
import { DuplicateReviewRow } from "./DuplicateReviewRow";
import { groupAddresses } from "./group-addresses";
import type { AccountReviews } from "./reviews-of";
import { TokenReviewRow } from "./TokenReviewRow";

const heading = "m-0 text-[13px] font-semibold text-[#c4c4d2]";

export function AccountAddressesDialog({
	account,
	addresses,
	onOpenChange,
	open,
	reviews,
}: {
	account: FinancialAccount;
	addresses: ChainAddress[];
	onOpenChange: (open: boolean) => void;
	open: boolean;
	reviews: AccountReviews;
}) {
	const { sync } = useChainSyncActions();
	const [adding, setAdding] = useState(false);
	const [showIgnored, setShowIgnored] = useState(false);
	const groups = groupAddresses(addresses);
	const showForm = adding || addresses.length === 0;
	return (
		<Dialog onOpenChange={onOpenChange} open={open}>
			<GlassDialogContent width={560}>
				<GlassDialogHeader
					description="Saldos e transações vêm do explorer de cada rede. Só o endereço público é enviado."
					icon={<LuWallet className="size-[18px]" />}
					title={`Endereços de ${getFinancialAccountDisplayName(account)}`}
				/>
				<DialogBody className="m-0 min-h-0 flex-1">
					<div className={glassDialogBody}>
						{addresses.length > 0 && (
							<ul className="m-0 grid list-none gap-2 p-0">
								{groups.map(group => (
									<AddressGroupRow
										accountId={account.id}
										group={group}
										key={group.address}
									/>
								))}
							</ul>
						)}
						{showForm && (
							<AddAddressForm
								accountId={account.id}
								onCancel={addresses.length ? () => setAdding(false) : undefined}
								onSaved={() => setAdding(false)}
							/>
						)}
						{reviews.duplicates.length > 0 && (
							<section className="grid gap-2">
								<h3 className={heading}>Parecidas com lançamentos seus</h3>
								{reviews.duplicates.map(row => (
									<DuplicateReviewRow key={row.id} row={row} />
								))}
							</section>
						)}
						{reviews.tokens.length > 0 && (
							<section className="grid gap-2">
								<h3 className={heading}>Tokens não reconhecidos</h3>
								<p className="m-0 text-[12.5px] text-[#8b8b9e]">
									Ficam fora do saldo até você dizer o que são. Tokens falsos copiam nomes
									conhecidos: na dúvida, ignore.
								</p>
								{reviews.tokens.map(token => (
									<TokenReviewRow
										key={`${token.networkId}:${token.contract}`}
										token={token}
									/>
								))}
							</section>
						)}
						{reviews.ignored.length > 0 && (
							<section className="grid gap-2">
								<Button
									aria-expanded={showIgnored}
									className="self-start justify-self-start"
									onClick={() => setShowIgnored(value => !value)}
									size="sm"
									variant="outline"
								>
									{showIgnored ? "Minimizar" : "Expandir"} ignorados (
									{reviews.ignored.length})
								</Button>
								{showIgnored &&
									reviews.ignored.map(token => (
										<TokenReviewRow
											key={`${token.networkId}:${token.contract}`}
											token={token}
										/>
									))}
							</section>
						)}
					</div>
				</DialogBody>
				<p className="m-0 px-[22px] pb-2 text-[11px] text-[#8b8b9e]">
					Dados de algumas redes:{" "}
					<a
						className="text-[#c4c4d2] underline underline-offset-2 hover:text-[#f4f4f8]"
						href="https://routescan.io"
						rel="noreferrer"
						target="_blank"
					>
						Powered by Routescan.io APIs
					</a>
				</p>
				{addresses.length > 0 && (
					<GlassDialogFooter>
						<Button
							disabled={sync.isPending || addresses.every(isSyncing)}
							onClick={() => sync.mutate(account.id)}
							variant="outline"
						>
							<LuRefreshCw /> Sincronizar agora
						</Button>
						<Button disabled={adding} onClick={() => setAdding(true)}>
							<LuPlus /> Vincular endereço
						</Button>
					</GlassDialogFooter>
				)}
			</GlassDialogContent>
		</Dialog>
	);
}
