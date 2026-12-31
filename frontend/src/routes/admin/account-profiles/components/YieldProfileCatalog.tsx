import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { LuPencil, LuPlus, LuTrash2 } from "react-icons/lu";
import { Button } from "@/components/ui/Button";
import { CollapsibleListingSection } from "@/components/ui/CollapsibleListingSection";
import { ConfirmActionButton } from "@/components/ui/ConfirmActionButton";
import { Skeleton } from "@/components/ui/Skeleton";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/Tooltip";
import {
	deleteFinancialAccountsYieldProfilesById,
	getFinancialAccountsYieldProfiles,
	getFinancialInstitutionsReviewCatalog,
} from "@/lib/api";
import { yieldProfileSummary } from "@/routes/accounts/components/yield-profile-summary";
import { type YieldProfile, YieldProfileDialog } from "@/routes/accounts/components/YieldProfileDialog";
import { showToast, useAuthStore } from "@/stores";

/** Global account profiles every user can pick for an account period. */
export function YieldProfileCatalog() {
	const client = useQueryClient();
	const userId = useAuthStore(state => state.user?.id);
	const [editing, setEditing] = useState<YieldProfile | "new" | null>(null);
	const profiles = useQuery({
		queryFn: () => getFinancialAccountsYieldProfiles({}).then(result => result.data),
		queryKey: ["admin-yield-profiles", userId],
	});
	const institutions = useQuery({
		queryFn: () => getFinancialInstitutionsReviewCatalog({}).then(result => result.data),
		queryKey: ["admin-institution-catalog", userId],
	});
	const remove = useMutation({
		mutationFn: (id: string) => deleteFinancialAccountsYieldProfilesById({ path: { id } }),
		onError: error => showToast(error.message, "negative"),
		onSuccess: () => {
			showToast("Perfil excluído.", "positive");
			void client.invalidateQueries({ queryKey: ["admin-yield-profiles", userId] });
			void client.invalidateQueries({ queryKey: ["account"] });
		},
	});
	const institutionName = (id: null | string) =>
		id ? (institutions.data?.find(institution => institution.id === id)?.name ?? id) : null;
	return (
		<CollapsibleListingSection
			description="Perfis de rendimento que qualquer conta pode escolher por período. Restritos a uma instituição, só valem nas contas dela."
			summary={
				profiles.isPending
					? "Carregando quantidade..."
					: profiles.isError
						? "Quantidade indisponível"
						: `${profiles.data?.length ?? 0} ${(profiles.data?.length ?? 0) === 1 ? "perfil" : "perfis"}`
			}
			title="Perfis de conta"
			toolbar={
				<Button onClick={() => setEditing("new")} size="sm" type="button" variant="outline">
					<LuPlus /> Novo perfil
				</Button>
			}
		>
			{profiles.isPending ? (
				<div className="space-y-3">
					<Skeleton className="h-16 w-full rounded-xl" />
					<Skeleton className="h-16 w-full rounded-xl" />
				</div>
			) : profiles.isError ? (
				<p role="alert">{profiles.error.message}</p>
			) : profiles.data.length ? (
				profiles.data.map(profile => (
					<div
						className="flex items-center justify-between gap-3 rounded-xl border p-4"
						key={profile.id}
					>
						<div className="min-w-0">
							<p className="truncate font-medium">
								{profile.name}
								{profile.institutionId && (
									<span className="text-muted-foreground text-sm font-normal">
										{" "}
										- {institutionName(profile.institutionId)}
									</span>
								)}
							</p>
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
					Nenhum perfil cadastrado. Crie perfis como 121% do CDI para o Cofrinho Turbinado.
				</p>
			)}
			{editing && (
				<YieldProfileDialog
					onClose={() => setEditing(null)}
					onSaved={() => {
						void client.invalidateQueries({ queryKey: ["admin-yield-profiles", userId] });
					}}
					profile={editing === "new" ? undefined : editing}
				/>
			)}
		</CollapsibleListingSection>
	);
}
