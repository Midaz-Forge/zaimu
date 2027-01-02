import { useQueryClient } from "@tanstack/react-query";
import { type ReactNode, useState } from "react";
import {
	CryptoAssetForm,
	type CryptoAssetFormInput,
	type StoredCryptoAsset,
} from "@/components/crypto-assets";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogHeader,
	DialogTitle,
	DialogTrigger,
} from "@/components/ui/Dialog";
import { patchCryptoAssetsByCode, postCryptoAssets } from "@/lib/api";
import { showToast } from "@/stores";
import { useCurrencyStore } from "@/stores/currency";

/** Admin dialog to create or edit a crypto asset; changes publish immediately. */
export function CryptoAssetFormDialog({ asset, trigger }: { asset?: StoredCryptoAsset; trigger: ReactNode }) {
	const [open, setOpen] = useState(false);
	const queryClient = useQueryClient();
	const submit = async (body: CryptoAssetFormInput) => {
		try {
			await (asset
				? patchCryptoAssetsByCode({
						body: {
							baseAssetCode: body.baseAssetCode,
							baseAssetUnits: body.baseAssetUnits,
							decimals: body.decimals,
							name: body.name,
							pegCurrency: body.pegCurrency,
						},
						path: { code: asset.code },
					})
				: postCryptoAssets({ body }));
			// Names and quote sources reach any converted value on screen.
			await Promise.all([
				queryClient.invalidateQueries(),
				useCurrencyStore.getState().refreshCryptoAssets(),
			]);
			showToast(asset ? "Criptomoeda atualizada" : "Criptomoeda criada", "positive");
			setOpen(false);
		} catch (error) {
			showToast(error instanceof Error ? error.message : String(error), "negative");
		}
	};
	return (
		<Dialog onOpenChange={setOpen} open={open}>
			<DialogTrigger asChild>{trigger}</DialogTrigger>
			<DialogContent>
				<DialogHeader>
					<DialogTitle>
						{asset ? `Editar criptomoeda - ${asset.code}` : "Criar criptomoeda"}
					</DialogTitle>
					<DialogDescription>
						{asset
							? "O símbolo não muda: para usar outro, crie uma referência de preço desta criptomoeda. As casas decimais só podem aumentar."
							: "O símbolo não pode ser alterado depois, e as casas decimais só podem aumentar."}
					</DialogDescription>
				</DialogHeader>
				{open && <CryptoAssetForm asset={asset} onCancel={() => setOpen(false)} onSubmit={submit} />}
			</DialogContent>
		</Dialog>
	);
}
