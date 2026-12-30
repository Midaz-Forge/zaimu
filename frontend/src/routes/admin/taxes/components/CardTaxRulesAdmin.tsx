import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { LuPencil, LuPlus, LuPower } from "react-icons/lu";
import { ActionGroup } from "@/components/ui/ActionGroup";
import { Button } from "@/components/ui/Button";
import { Skeleton } from "@/components/ui/Skeleton";
import {
	getAdminCardTaxRules,
	type GetAdminCardTaxRulesStatus200,
	patchAdminCardTaxRulesById,
} from "@/lib/api";
import { mutationCacheMeta } from "@/lib/mutation-cache";
import { showToast } from "@/stores";
import { CardTaxRuleEditor } from "./CardTaxRuleEditor";

type CardTaxRule = GetAdminCardTaxRulesStatus200[number];

export function CardTaxRulesAdmin() {
	const queryClient = useQueryClient();
	const rules = useQuery({
		queryFn: () => getAdminCardTaxRules({}).then(result => result.data),
		queryKey: ["admin-card-tax-rules"],
	});
	const [editing, setEditing] = useState<CardTaxRule | null | undefined>();
	const [pending, setPending] = useState<string[]>([]);
	const toggle = useMutation({
		meta: mutationCacheMeta("tax"),
		mutationFn: (rule: CardTaxRule) =>
			patchAdminCardTaxRulesById({
				body: { isActive: !rule.isActive },
				path: { id: rule.id },
			}).then(result => result.data),
		onError: error => showToast(error.message, "negative"),
		onMutate: rule => setPending(current => [...current, rule.id]),
		onSettled: (_data, _error, rule) => setPending(current => current.filter(id => id !== rule.id)),
		onSuccess: async () => {
			await queryClient.invalidateQueries({ queryKey: ["admin-card-tax-rules"] });
			showToast("Disponibilidade atualizada.", "positive");
		},
	});
	return (
		<section className="bg-card grid gap-3 rounded-2xl border p-4 sm:p-6">
			<div className="flex flex-wrap items-center justify-between gap-3">
				<div>
					<h2 className="text-base font-semibold">Impostos de cartão</h2>
					<p className="text-muted-foreground text-sm">
						Alíquotas por país e moeda para associar automaticamente IOF e taxas de compras ao
						lançamento original. Atualize quando a norma do país mudar.
					</p>
				</div>
				<Button onClick={() => setEditing(null)} variant="default">
					<LuPlus />
					Cadastrar regra
				</Button>
			</div>
			{rules.isPending ? (
				<Skeleton className="h-32 w-full" />
			) : rules.isError ? (
				<p role="alert">{rules.error.message}</p>
			) : (
				rules.data.map(rule => (
					<div
						className="bg-background/50 flex flex-wrap items-center justify-between gap-3 rounded-xl border p-4"
						key={rule.id}
					>
						<div>
							<p className="font-medium">
								{rule.countryCode} / {rule.currency} · {rule.name}
							</p>
							<p className="text-muted-foreground text-sm">
								{rule.code} · {rule.ratePercent}% · Taxa:{" "}
								{rule.feeName ?? "descrição do banco"} ·{" "}
								{rule.isActive ? "Disponível" : "Desativada"}
							</p>
						</div>
						<ActionGroup>
							<Button
								disabled={pending.includes(rule.id)}
								onClick={() => setEditing(rule)}
								variant="outline"
							>
								<LuPencil />
								Editar
							</Button>
							<Button
								disabled={pending.includes(rule.id)}
								onClick={() => toggle.mutate(rule)}
								variant="outline"
							>
								<LuPower />
								{rule.isActive ? "Desativar" : "Ativar"}
							</Button>
						</ActionGroup>
					</div>
				))
			)}
			{editing !== undefined && (
				<CardTaxRuleEditor onClose={() => setEditing(undefined)} rule={editing} />
			)}
		</section>
	);
}
