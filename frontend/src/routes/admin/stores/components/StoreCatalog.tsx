import { type InfiniteData, useInfiniteQuery } from "@tanstack/react-query";
import { ActionGroup } from "@/components/ui/ActionGroup";
import { Button } from "@/components/ui/Button";
import { CollapsibleListingSection } from "@/components/ui/CollapsibleListingSection";
import { FormField } from "@/components/ui/FormField";
import { Skeleton } from "@/components/ui/Skeleton";
import { useDebouncedInput } from "@/hooks/use-debounced-input";
import { useUrlViewState } from "@/hooks/use-url-view-state";
import type { StorePage } from "@/lib/api";
import { dataService } from "@/lib/dataService";
import { queryKeys, useCacheIdentity } from "@/lib/query-cache";
import { viewString } from "@/lib/view-state";
import { StoreCatalogRow } from "./StoreCatalogRow";

export function StoreCatalog() {
	const identity = useCacheIdentity();
	const [search, setSearch] = useUrlViewState("search", "", viewString);
	const [input, setInput] = useDebouncedInput(search, setSearch);
	const query = useInfiniteQuery<
		StorePage,
		Error,
		InfiniteData<StorePage>,
		readonly unknown[],
		string | undefined
	>({
		enabled: identity !== null,
		getNextPageParam: page => (page.hasMore ? (page.nextCursor ?? undefined) : undefined),
		initialPageParam: undefined as string | undefined,
		queryFn: ({ pageParam }) => dataService.stores.getPage({ cursor: pageParam, limit: 50, search }),
		queryKey: [...queryKeys.stores.list(identity!), { search }],
	});
	const stores = query.data?.pages.flatMap(page => page.items) ?? [];
	return (
		<CollapsibleListingSection
			description="Qualquer pessoa adiciona lojas. Corrigir ou juntar aqui vale para todos na hora."
			summary={
				query.isPending
					? "Carregando lojas..."
					: query.isError
						? "Lojas indisponíveis"
						: `${stores.length}${query.hasNextPage ? "+" : ""} ${stores.length === 1 ? "loja" : "lojas"}`
			}
			title="Catálogo global"
			toolbar={
				<FormField
					id="store-search"
					label="Buscar loja"
					name="store-search"
					onChange={event => setInput(event.currentTarget.value)}
					placeholder="Ex: Supermercado São José"
					type="text"
					value={input}
				/>
			}
		>
			{query.isPending ? (
				<div className="space-y-3">
					{[0, 1, 2].map(id => (
						<Skeleton className="h-16 w-full rounded-xl" key={id} />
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
			) : stores.length ? (
				<>
					{stores.map(store => (
						<StoreCatalogRow key={store.id} store={store} />
					))}
					{query.hasNextPage && (
						<ActionGroup>
							<Button
								disabled={query.isFetchingNextPage}
								onClick={() => void query.fetchNextPage()}
								variant="outline"
							>
								{query.isFetchingNextPage ? "Carregando..." : "Carregar mais"}
							</Button>
						</ActionGroup>
					)}
				</>
			) : (
				<p className="text-muted-foreground text-sm">
					{search ? "Nenhuma loja encontrada." : "Nenhuma loja cadastrada."}
				</p>
			)}
		</CollapsibleListingSection>
	);
}
