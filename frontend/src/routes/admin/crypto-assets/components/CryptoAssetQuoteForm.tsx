import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import type { StoredCryptoAsset } from "@/components/crypto-assets";
import { CurrencySelect } from "@/components/currency/CurrencySelect";
import { ActionGroup } from "@/components/ui/ActionGroup";
import { Button } from "@/components/ui/Button";
import { DateField } from "@/components/ui/DateField";
import { NumericField } from "@/components/ui/NumericField";
import { putCryptoAssetsByCodeQuotesByDate } from "@/lib/api";
import { getLocalDateKey } from "@/lib/date";
import { showToast } from "@/stores";

export function CryptoAssetQuoteForm({ asset, networkId }: { asset: StoredCryptoAsset; networkId?: string }) {
	const queryClient = useQueryClient();
	const [date, setDate] = useState(getLocalDateKey());
	const [currency, setCurrency] = useState(asset.pegCurrency ?? "USD");
	const [price, setPrice] = useState("");
	const [pending, setPending] = useState(false);
	return (
		<form
			className="grid gap-4 sm:grid-cols-2"
			onSubmit={event => {
				event.preventDefault();
				setPending(true);
				void putCryptoAssetsByCodeQuotesByDate({
					body: { price, quoteCurrency: currency },
					path: { code: asset.code, date },
					query: networkId ? { networkId } : undefined,
				})
					.then(async () => {
						// Any converted value on screen may depend on this quote.
						await queryClient.invalidateQueries();
						setPrice("");
						showToast("Cotação salva", "positive");
					})
					.catch(error => showToast(error.message, "negative"))
					.finally(() => setPending(false));
			}}
		>
			<DateField
				id="crypto-asset-quote-date"
				label="Data"
				max={getLocalDateKey()}
				name="crypto-asset-quote-date"
				onValueChange={setDate}
				required
				value={date}
			/>
			<CurrencySelect assetKind="fiat" onValueChange={setCurrency} value={currency} />
			<NumericField
				decimalScale={18}
				id="crypto-asset-quote-price"
				label={`Valor de 1 ${asset.code}`}
				onValueChange={setPrice}
				placeholder="1,08"
				required
				value={price}
			/>
			<ActionGroup className="sm:self-end">
				<Button disabled={pending || !date || !currency || !(Number(price) > 0)} type="submit">
					Salvar cotação
				</Button>
			</ActionGroup>
		</form>
	);
}
