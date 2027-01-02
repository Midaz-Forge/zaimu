import { type ReactNode, useState } from "react";
import type { StoredCryptoAsset } from "@/components/crypto-assets";
import {
	Dialog,
	DialogBody,
	DialogContent,
	DialogDescription,
	DialogHeader,
	DialogTitle,
	DialogTrigger,
} from "@/components/ui/Dialog";
import { CryptoAssetQuoteForm } from "./CryptoAssetQuoteForm";
import { CryptoAssetQuoteList } from "./CryptoAssetQuoteList";

/** Manual quotes of an asset without a market price, either globally or on one network. */
export function CryptoAssetQuotesDialog({
	asset,
	networkId,
	networkName,
	pegCurrency,
	trigger,
}: {
	asset: StoredCryptoAsset;
	networkId?: string;
	networkName?: string;
	/** Fiat parity of the rule in scope; overrides the asset's own peg when it comes from a network rule. */
	pegCurrency?: string | null;
	trigger: ReactNode;
}) {
	const [open, setOpen] = useState(false);
	const peg = pegCurrency === undefined ? asset.pegCurrency : pegCurrency;
	return (
		<Dialog onOpenChange={setOpen} open={open}>
			<DialogTrigger asChild>{trigger}</DialogTrigger>
			<DialogContent>
				<DialogHeader>
					<DialogTitle>
						Cotações - {asset.code}
						{networkId ? ` em ${networkName ?? networkId}` : ""}
					</DialogTitle>
					<DialogDescription>
						{peg
							? `Sem cotação na data, 1 ${asset.code} vale 1 ${peg}. Uma cotação manual corrige somente o dia informado.`
							: "Cada cotação vale até a próxima informada. Datas anteriores à primeira ficam sem cotação."}
					</DialogDescription>
				</DialogHeader>
				{open && (
					<DialogBody>
						<div className="space-y-6">
							<CryptoAssetQuoteForm asset={asset} networkId={networkId} />
							<CryptoAssetQuoteList asset={asset} networkId={networkId} />
						</div>
					</DialogBody>
				)}
			</DialogContent>
		</Dialog>
	);
}
