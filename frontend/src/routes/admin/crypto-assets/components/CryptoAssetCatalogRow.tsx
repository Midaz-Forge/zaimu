import { LuChartLine, LuGlobe, LuPencil } from "react-icons/lu";
import { quoteSource, quoteSourceLabel, type StoredCryptoAsset } from "@/components/crypto-assets";
import { ActionGroup } from "@/components/ui/ActionGroup";
import { Button } from "@/components/ui/Button";
import { CryptoAssetFormDialog } from "./CryptoAssetFormDialog";
import { CryptoAssetNetworkQuotesDialog } from "./CryptoAssetNetworkQuotesDialog";
import { CryptoAssetQuotesDialog } from "./CryptoAssetQuotesDialog";

export function CryptoAssetCatalogRow({ asset }: { asset: StoredCryptoAsset }) {
	const source = quoteSource(asset);
	return (
		<article className="flex min-w-0 flex-wrap items-center gap-3 rounded-xl border p-4">
			<div className="min-w-0 flex-1 space-y-1">
				<h3 className="font-semibold break-words">
					{asset.code} - {asset.name}
				</h3>
				<p className="text-muted-foreground text-sm break-words">
					{quoteSourceLabel(asset)} · {asset.decimals}{" "}
					{asset.decimals === 1 ? "casa decimal" : "casas decimais"}
				</p>
			</div>
			<ActionGroup>
				{(source === "MANUAL" || source === "PEG") && (
					<CryptoAssetQuotesDialog
						asset={asset}
						trigger={
							<Button aria-label={`Cotações de ${asset.name}`} size="icon-sm" variant="outline">
								<LuChartLine />
							</Button>
						}
					/>
				)}
				<CryptoAssetNetworkQuotesDialog
					asset={asset}
					trigger={
						<Button
							aria-label={`Cotações por rede de ${asset.name}`}
							size="icon-sm"
							variant="outline"
						>
							<LuGlobe />
						</Button>
					}
				/>
				<CryptoAssetFormDialog
					asset={asset}
					trigger={
						<Button aria-label={`Editar ${asset.name}`} size="icon-sm" variant="outline">
							<LuPencil />
						</Button>
					}
				/>
			</ActionGroup>
		</article>
	);
}
