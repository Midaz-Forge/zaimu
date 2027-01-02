import { useQuery, useQueryClient } from "@tanstack/react-query";
import { LuTrash2 } from "react-icons/lu";
import type { StoredCryptoAsset } from "@/components/crypto-assets";
import { ActionGroup } from "@/components/ui/ActionGroup";
import { Button } from "@/components/ui/Button";
import { ConfirmActionButton } from "@/components/ui/ConfirmActionButton";
import { Skeleton } from "@/components/ui/Skeleton";
import { deleteCryptoAssetsByCodeQuotesByDate, getCryptoAssetsByCodeQuotes } from "@/lib/api";
import { showToast } from "@/stores";

const formatDate = (date: string) => date.split("-").reverse().join("/");

export function CryptoAssetQuoteList({ asset, networkId }: { asset: StoredCryptoAsset; networkId?: string }) {
	const queryClient = useQueryClient();
	const query = useQuery({
		queryFn: () =>
			getCryptoAssetsByCodeQuotes({
				path: { code: asset.code },
				query: networkId ? { networkId } : undefined,
			}).then(result => result.data),
		queryKey: ["admin-crypto-assets", "quotes", asset.code, networkId ?? ""],
	});
	if (query.isPending)
		return (
			<div className="space-y-2">
				{[0, 1].map(id => (
					<Skeleton className="h-14 w-full rounded-xl" key={id} />
				))}
			</div>
		);
	if (query.isError)
		return (
			<div className="space-y-3">
				<p role="alert">{query.error.message}</p>
				<ActionGroup>
					<Button onClick={() => void query.refetch()} variant="outline">
						Tentar novamente
					</Button>
				</ActionGroup>
			</div>
		);
	if (!query.data.length)
		return <p className="text-muted-foreground text-sm">Nenhuma cotação manual informada.</p>;
	return (
		<ul className="space-y-2">
			{query.data.map(quote => (
				<li className="flex items-center gap-3 rounded-xl border p-3" key={quote.date}>
					<span className="text-muted-foreground text-sm">{formatDate(quote.date)}</span>
					<span className="min-w-0 flex-1 text-right font-medium break-all">
						{quote.price.replace(".", ",")} {quote.quoteCurrency}
					</span>
					<ConfirmActionButton
						aria-label={`Excluir cotação de ${formatDate(quote.date)}`}
						confirmation="Excluir esta cotação?"
						onConfirm={() =>
							deleteCryptoAssetsByCodeQuotesByDate({
								path: { code: asset.code, date: quote.date },
								query: networkId ? { networkId } : undefined,
							})
								.then(async () => {
									await queryClient.invalidateQueries();
									showToast("Cotação excluída", "positive");
								})
								.catch(error => {
									showToast(error.message, "negative");
								})
						}
						size="icon-sm"
						variant="outline"
					>
						<LuTrash2 />
					</ConfirmActionButton>
				</li>
			))}
		</ul>
	);
}
