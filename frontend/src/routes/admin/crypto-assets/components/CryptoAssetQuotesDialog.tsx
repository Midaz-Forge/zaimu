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

/** Manual quotes of an asset without a market price. */
export function CryptoAssetQuotesDialog({
	asset,
	trigger,
}: {
	asset: StoredCryptoAsset;
	trigger: ReactNode;
}) {
	const [open, setOpen] = useState(false);
	return (
		<Dialog onOpenChange={setOpen} open={open}>
			<DialogTrigger asChild>{trigger}</DialogTrigger>
			<DialogContent>
				<DialogHeader>
					<DialogTitle>Cotações - {asset.code}</DialogTitle>
					<DialogDescription>
						{asset.pegCurrency
							? `Sem cotação na data, 1 ${asset.code} vale 1 ${asset.pegCurrency}. Uma cotação manual corrige somente o dia informado.`
							: "Cada cotação vale até a próxima informada. Datas anteriores à primeira ficam sem cotação."}
					</DialogDescription>
				</DialogHeader>
				{open && (
					<DialogBody>
						<div className="space-y-6">
							<CryptoAssetQuoteForm asset={asset} />
							<CryptoAssetQuoteList asset={asset} />
						</div>
					</DialogBody>
				)}
			</DialogContent>
		</Dialog>
	);
}
