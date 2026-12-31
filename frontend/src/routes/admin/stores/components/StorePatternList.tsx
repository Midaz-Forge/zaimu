import { useMutation, useQuery } from "@tanstack/react-query";
import { LuTrash2 } from "react-icons/lu";
import { Chip } from "@/components/ui/Chip";
import { CollapsibleListingSection } from "@/components/ui/CollapsibleListingSection";
import { ConfirmActionButton } from "@/components/ui/ConfirmActionButton";
import { Skeleton } from "@/components/ui/Skeleton";
import { deleteStoresPatterns, getStoresPatterns } from "@/lib/api";
import { showToast } from "@/stores";
import { useAuthStore } from "@/stores/auth";
import { patternPositionPhrase } from "../../../../../../shared/pattern-position";

/** Patterns of bank descriptions that name the store for every user: built-in and approved ones. */
export function StorePatternList() {
	const userId = useAuthStore(state => state.user?.id);
	const query = useQuery({
		queryFn: () => getStoresPatterns({}).then(result => result.data),
		// Under the review key: approving a suggestion refreshes this list too.
		queryKey: ["store-review", userId, "patterns"],
	});
	const remove = useMutation({
		meta: { cacheOperations: ["storeReview"] },
		mutationFn: (pattern: string) => deleteStoresPatterns({ query: { pattern } }),
		onError: error => showToast(error.message, "negative"),
		onSuccess: () => showToast("Regra excluída", "positive"),
	});
	const total = query.data?.length ?? 0;
	return (
		<CollapsibleListingSection
			description="Padrões de descrição que definem a loja das compras novas de todos os usuários."
			summary={
				query.isPending
					? "Carregando quantidade..."
					: query.isError
						? "Quantidade indisponível"
						: `${total} ${total === 1 ? "regra" : "regras"}`
			}
			title="Regras"
		>
			{query.isPending ? (
				<Skeleton className="h-40 w-full rounded-xl" />
			) : query.isError ? (
				<p role="alert">{query.error.message}</p>
			) : (
				query.data.map(({ pattern, position, storeName, system }) => (
					<article className="flex min-w-0 items-center gap-3 rounded-xl border p-4" key={pattern}>
						<div className="min-w-0 flex-1">
							<h3 className="font-semibold break-words">{storeName}</h3>
							<p className="text-muted-foreground text-sm break-words">
								{patternPositionPhrase(position, pattern)}
							</p>
						</div>
						{system ? (
							<Chip>Do sistema</Chip>
						) : (
							<ConfirmActionButton
								aria-label={`Excluir regra ${pattern}`}
								confirmation="Excluir esta regra? As compras já preenchidas mantêm a loja."
								disabled={remove.isPending}
								onConfirm={() => remove.mutate(pattern)}
								size="icon-sm"
								variant="destructive"
							>
								<LuTrash2 />
							</ConfirmActionButton>
						)}
					</article>
				))
			)}
		</CollapsibleListingSection>
	);
}
