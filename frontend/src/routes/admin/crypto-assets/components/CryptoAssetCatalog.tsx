import { useState } from "react";
import { useCryptoAssets } from "@/components/crypto-assets";
import { ActionGroup } from "@/components/ui/ActionGroup";
import { Button } from "@/components/ui/Button";
import { CollapsibleListingSection } from "@/components/ui/CollapsibleListingSection";
import { FormField } from "@/components/ui/FormField";
import { Skeleton } from "@/components/ui/Skeleton";
import { useDebouncedInput } from "@/hooks/use-debounced-input";
import { useUrlViewState } from "@/hooks/use-url-view-state";
import { viewString } from "@/lib/view-state";
import { CryptoAssetCatalogRow } from "./CryptoAssetCatalogRow";

const pageSize = 30;

export function CryptoAssetCatalog() {
	const [search, setSearch] = useUrlViewState("search", "", viewString);
	const [input, setInput] = useDebouncedInput(search, setSearch);
	const [visible, setVisible] = useState(pageSize);
	const query = useCryptoAssets();
	const term = search.trim().toLocaleLowerCase();
	const assets = query.data?.filter(asset =>
		[asset.code, asset.name, asset.baseAssetCode ?? ""].some(text =>
			text.toLocaleLowerCase().includes(term),
		),
	);
	const total = query.data?.length ?? 0;
	return (
		<CollapsibleListingSection
			description="A cotação do ativo vale por padrão em todas as redes; regras por rede podem substituí-la com referência de preço em outra criptomoeda ou rede, paridade com moeda fiduciária ou valores informados."
			summary={
				query.isPending
					? "Carregando quantidade..."
					: query.isError
						? "Quantidade indisponível"
						: `${total} ${total === 1 ? "criptomoeda" : "criptomoedas"}`
			}
			title="Catálogo global"
			toolbar={
				<FormField
					id="crypto-asset-search"
					label="Buscar criptomoeda"
					name="crypto-asset-search"
					onChange={event => {
						setInput(event.currentTarget.value);
						setVisible(pageSize);
					}}
					placeholder="Ex: USDC"
					type="text"
					value={input}
				/>
			}
		>
			{query.isPending ? (
				<div className="space-y-3">
					{[0, 1, 2].map(id => (
						<Skeleton className="h-20 w-full rounded-xl" key={id} />
					))}
				</div>
			) : query.isError ? (
				<div className="space-y-3">
					<p role="alert">{query.error.message}</p>
					<ActionGroup>
						<Button onClick={() => void query.refetch()} variant="outline">
							Tentar novamente
						</Button>
					</ActionGroup>
				</div>
			) : assets?.length ? (
				<>
					{assets.slice(0, visible).map(asset => (
						<CryptoAssetCatalogRow asset={asset} key={asset.code} />
					))}
					{assets.length > visible && (
						<ActionGroup>
							<Button onClick={() => setVisible(count => count + pageSize)} variant="outline">
								Mostrar mais
							</Button>
						</ActionGroup>
					)}
				</>
			) : (
				<p className="text-muted-foreground text-sm">Nenhuma criptomoeda encontrada.</p>
			)}
		</CollapsibleListingSection>
	);
}
