import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { LuMerge } from "react-icons/lu";
import { ActionGroup } from "@/components/ui/ActionGroup";
import { Button } from "@/components/ui/Button";
import { CheckboxField } from "@/components/ui/CheckboxField";
import { CustomSelect } from "@/components/ui/CustomSelect";
import { Skeleton } from "@/components/ui/Skeleton";
import { CatSpinner } from "@/components/ui/ZaimuLoader";
import {
	getFinancialInstitutionsReviewCatalogByIdMergePreview,
	postFinancialInstitutionsReviewCatalogByIdMerge,
} from "@/lib/api";
import { captureCacheMutation, invalidateMutationCache, mutationCacheMeta } from "@/lib/mutation-cache";
import { showToast } from "@/stores";
import { MergeConflictRow } from "./MergeConflictRow";
import type { AdminInstitution } from "./types";

type Resolution = "SOURCE" | "TARGET";

/** Folds an approved catalog institution into another, resolving rules both sides set differently. */
export function MaterializedInstitutionMerge({
	approvedInstitutions,
	institution,
	onDone,
}: {
	approvedInstitutions: AdminInstitution[];
	institution: AdminInstitution;
	onDone: () => void;
}) {
	const queryClient = useQueryClient();
	const [target, setTarget] = useState<string>();
	const [asAlias, setAsAlias] = useState(true);
	const [resolutions, setResolutions] = useState<Record<string, Resolution>>({});
	const [pending, setPending] = useState(false);
	const preview = useQuery({
		enabled: !!target,
		queryFn: () =>
			getFinancialInstitutionsReviewCatalogByIdMergePreview({
				path: { id: institution.id },
				query: { targetId: target! },
			}).then(result => result.data),
		queryKey: ["institution-merge-preview", institution.id, target],
	});
	const targetName = approvedInstitutions.find(item => item.id === target)?.name;
	const conflicts = preview.data?.conflicts ?? [];
	const resolved = conflicts.every(conflict => resolutions[conflict.key] !== undefined);
	const canMerge = !!target && preview.isSuccess && resolved && !pending;
	const merge = async () => {
		if (!target || !canMerge) return;
		const start = captureCacheMutation();
		setPending(true);
		try {
			await postFinancialInstitutionsReviewCatalogByIdMerge({
				body: {
					asAlias,
					resolutions: Object.fromEntries(
						conflicts.flatMap(conflict => {
							const resolution = resolutions[conflict.key];
							return resolution ? [[conflict.key, resolution]] : [];
						}),
					),
					targetId: target,
				},
				path: { id: institution.id },
			}).then(result => result.data);
			showToast(
				targetName ? `${institution.name} foi mesclada em ${targetName}` : "Instituição mesclada",
				"positive",
			);
			onDone();
			await invalidateMutationCache(queryClient, start, {
				...mutationCacheMeta("institution"),
				awaitRefetch: true,
			});
		} catch (error) {
			showToast(
				error instanceof Error ? error.message : "Não foi possível mesclar a instituição",
				"negative",
			);
		} finally {
			setPending(false);
		}
	};
	return (
		<div className="grid gap-3 rounded-xl border p-3">
			<p className="text-muted-foreground text-sm">
				{asAlias
					? `O nome e os outros nomes de ${institution.name} passam a ser apelidos da instituição escolhida, que também recebe as contas, perfis, políticas, logo e vínculos da sincronização bancária.`
					: `${institution.name} deixa de existir como instituição própria: a instituição escolhida recebe as contas, perfis, políticas, logo e vínculos da sincronização bancária, sem registrar seus nomes como apelidos.`}
			</p>
			<CustomSelect
				disabled={pending}
				label="Instituição de destino"
				onValueChange={value => {
					setTarget(value || undefined);
					setResolutions({});
				}}
				options={approvedInstitutions
					.filter(item => item.id !== institution.id)
					.map(item => ({
						keywords: item.aliases ?? [],
						label: item.name,
						value: item.id,
					}))}
				placeholder="Ex: Banco Inter"
				required
				searchable
				value={target}
			/>
			<CheckboxField
				checkboxProps={{
					checked: asAlias,
					disabled: pending,
					onCheckedChange: checked => setAsAlias(checked === true),
				}}
			>
				Registrar os nomes como apelidos
			</CheckboxField>
			{target && preview.isPending && <Skeleton className="h-20 w-full rounded-xl" />}
			{target && preview.isError && (
				<p role="alert">
					{preview.error instanceof Error
						? preview.error.message
						: "Não foi possível conferir as regras das instituições."}
				</p>
			)}
			{target && preview.isSuccess && conflicts.length > 0 && (
				<div className="grid gap-2">
					<h4 className="font-semibold">Regras definidas e diferentes</h4>
					<p className="text-muted-foreground text-sm">
						As duas instituições definem estas regras com valores diferentes. Escolha qual valor
						valerá no destino; regras definidas em apenas uma delas são preservadas
						automaticamente.
					</p>
					{conflicts.map(conflict => (
						<MergeConflictRow
							conflict={conflict}
							key={conflict.key}
							onResolve={resolution =>
								setResolutions(previous => ({
									...previous,
									[conflict.key]: resolution,
								}))
							}
							resolution={resolutions[conflict.key]}
							sourceName={institution.name}
							targetName={targetName ?? "destino"}
						/>
					))}
				</div>
			)}
			{target && preview.isSuccess && conflicts.length === 0 && (
				<p className="text-muted-foreground text-sm">
					Nenhuma regra definida pelas duas instituições é diferente. As regras conhecidas de cada
					uma são preservadas.
				</p>
			)}
			<ActionGroup>
				<Button disabled={!canMerge} onClick={() => void merge()} type="button">
					{pending ? <CatSpinner size={20} /> : <LuMerge />}
					{pending ? "Processando..." : "Mesclar instituição"}
				</Button>
			</ActionGroup>
		</div>
	);
}
