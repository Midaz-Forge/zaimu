import { useMutation, useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { LuPencil, LuPlus, LuTrash2 } from "react-icons/lu";
import { Button } from "@/components/ui/Button";
import { ConfirmActionButton } from "@/components/ui/ConfirmActionButton";
import { Skeleton } from "@/components/ui/Skeleton";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/Tooltip";
import { deleteFinancialAccountsYieldProfilesById } from "@/lib/api";
import { useCacheIdentity } from "@/lib/query-cache";
import { showToast } from "@/stores";
import { yieldProfileSummary } from "./yield-profile-summary";
import { yieldProfilesQuery } from "./yield-profiles";
import { type YieldProfile, YieldProfileDialog } from "./YieldProfileDialog";

/** The user's profiles that an account of this institution can use. */
export function YieldProfileList({ institution }: { institution?: { id: string; name: string } }) {
	const identity = useCacheIdentity();
	const [editing, setEditing] = useState<YieldProfile | "new" | null>(null);
	const profiles = useQuery(yieldProfilesQuery(identity!));
	const remove = useMutation({
		meta: { cacheOperations: ["account"] },
		mutationFn: (id: string) => deleteFinancialAccountsYieldProfilesById({ path: { id } }),
		onError: error => showToast(error.message, "negative"),
		onSuccess: () => showToast("Perfil excluído.", "positive"),
	});
	const applicable = profiles.data?.filter(
		profile => profile.institutionId === null || profile.institutionId === institution?.id,
	);
	return (
		<section className="space-y-3">
			<div className="flex items-center justify-between gap-3">
				<h3 className="font-medium">Seus perfis</h3>
				<Button onClick={() => setEditing("new")} size="sm" type="button" variant="outline">
					<LuPlus /> Novo perfil
				</Button>
			</div>
			{profiles.isPending ? (
				<Skeleton className="h-16 w-full" />
			) : profiles.isError ? (
				<p role="alert">{profiles.error.message}</p>
			) : applicable?.length ? (
				applicable.map(profile => (
					<div
						className="flex items-center justify-between gap-3 rounded-xl border p-4"
						key={profile.id}
					>
						<div className="min-w-0">
							<p className="truncate font-medium">{profile.name}</p>
							<p className="text-muted-foreground text-sm">{yieldProfileSummary(profile)}</p>
						</div>
						<div className="flex shrink-0 gap-2">
							<Tooltip>
								<TooltipTrigger asChild>
									<Button
										aria-label={`Editar ${profile.name}`}
										onClick={() => setEditing(profile)}
										size="icon-sm"
										type="button"
										variant="outline"
									>
										<LuPencil />
									</Button>
								</TooltipTrigger>
								<TooltipContent>Editar perfil</TooltipContent>
							</Tooltip>
							<ConfirmActionButton
								aria-label={`Excluir ${profile.name}`}
								confirmation="Excluir perfil? Os períodos dele voltam ao padrão."
								disabled={remove.isPending}
								onConfirm={() => remove.mutate(profile.id)}
								size="icon-sm"
								type="button"
								variant="outline"
							>
								<LuTrash2 />
							</ConfirmActionButton>
						</div>
					</div>
				))
			) : (
				<p className="text-muted-foreground text-sm">
					Crie um perfil para um rendimento que vale só em alguns períodos, como 121% do CDI
					enquanto a meta do mês estiver cumprida.
				</p>
			)}
			{editing && (
				<YieldProfileDialog
					institution={institution}
					onClose={() => setEditing(null)}
					profile={editing === "new" ? undefined : editing}
				/>
			)}
		</section>
	);
}
