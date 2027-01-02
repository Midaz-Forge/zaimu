import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { CustomSelect } from "@/components/ui/CustomSelect";
import { FormField } from "@/components/ui/FormField";
import {
	getRewardsPrograms,
	type GetRewardsProgramsStatus200,
	getRewardsProgramsSuggestions,
	postRewardsProgramsCatalog,
	postRewardsProgramsSuggestionsByIdApprove,
	postRewardsProgramsSuggestionsByIdReject,
} from "@/lib/api";
import { toast } from "@/lib/toast";
import { AdminPageLayout } from "../../components/AdminPageLayout";

type RewardsProgram = GetRewardsProgramsStatus200[number];

const TYPE_LABELS: Record<RewardsProgram["type"], string> = {
	AIRLINE: "Companhia aérea",
	GIFT_CARD: "Cartão-presente",
	OTHER: "Outro",
	PRODUCT: "Produto",
	SERVICE: "Serviço",
	STORE: "Loja",
};
const TYPE_OPTIONS = Object.entries(TYPE_LABELS).map(([value, label]) => ({ label, value }));

const invalidate = (queryClient: ReturnType<typeof useQueryClient>) => {
	void queryClient.invalidateQueries({ queryKey: ["rewards-programs"] });
	void queryClient.invalidateQueries({ queryKey: ["rewards-programs-admin"] });
};

export function RewardsProgramsPage() {
	const queryClient = useQueryClient();
	const suggestions = useQuery({
		queryFn: () => getRewardsProgramsSuggestions({}).then(result => result.data),
		queryKey: ["rewards-programs-admin", "suggestions"],
	});
	const catalog = useQuery({
		queryFn: () => getRewardsPrograms({}).then(result => result.data),
		queryKey: ["rewards-programs-admin", "catalog"],
	});
	const [name, setName] = useState("");
	const [type, setType] = useState<RewardsProgram["type"]>("AIRLINE");
	const review = useMutation({
		mutationFn: ({ decision, id }: { decision: "approve" | "reject"; id: string }) =>
			(decision === "approve"
				? postRewardsProgramsSuggestionsByIdApprove({ path: { id } })
				: postRewardsProgramsSuggestionsByIdReject({ path: { id } })
			).then(result => result.data),
		onError: error => toast.error(error.message),
		onSuccess: () => invalidate(queryClient),
	});
	const create = useMutation({
		mutationFn: () => postRewardsProgramsCatalog({ body: { name: name.trim(), type } }),
		onError: error => toast.error(error.message),
		onSuccess: () => {
			setName("");
			invalidate(queryClient);
			toast.info("Programa incluído no catálogo");
		},
	});
	const pendingSuggestions = suggestions.data ?? [];
	const approvedCatalog = (catalog.data ?? []).filter(item => item.status === "APPROVED");

	return (
		<AdminPageLayout
			description="Mantenha o catálogo de programas de recompensas e revise as sugestões dos usuários."
			title="Programas de recompensas"
		>
			<section className="space-y-3">
				<h2 className="m-0 text-base font-bold">Sugestões dos usuários</h2>
				{pendingSuggestions.length === 0 ? (
					<p className="text-muted-foreground m-0 text-sm">
						{suggestions.isPending ? "Carregando…" : "Nenhuma sugestão pendente."}
					</p>
				) : (
					<Card className="divide-y p-0" variant="glass">
						{pendingSuggestions.map(program => (
							<div className="flex flex-wrap items-center gap-3 px-4 py-3" key={program.id}>
								<div className="min-w-0 flex-1">
									<p className="m-0 text-sm font-semibold">{program.name}</p>
									<p className="text-muted-foreground m-0 text-xs">
										{TYPE_LABELS[program.type]}
									</p>
								</div>
								<Button
									disabled={review.isPending}
									onClick={() => review.mutate({ decision: "approve", id: program.id })}
									size="sm"
								>
									Aprovar
								</Button>
								<Button
									disabled={review.isPending}
									onClick={() => review.mutate({ decision: "reject", id: program.id })}
									size="sm"
									variant="outline"
								>
									Rejeitar
								</Button>
							</div>
						))}
					</Card>
				)}
			</section>
			<section className="space-y-3">
				<h2 className="m-0 text-base font-bold">Catálogo</h2>
				<Card
					className="grid gap-3 p-4 sm:grid-cols-[minmax(0,1fr)_220px_auto] sm:items-end"
					variant="glass"
				>
					<FormField
						autoComplete="off"
						id="rewards-program-name"
						label="Nome do programa"
						name="rewards-program-name"
						onChange={event => setName(event.currentTarget.value)}
						placeholder="Ex: LATAM Pass"
						type="text"
						value={name}
					/>
					<CustomSelect
						label="Tipo"
						onValueChange={value => setType(value as RewardsProgram["type"])}
						options={TYPE_OPTIONS}
						placeholder="Selecione o tipo"
						required
						value={type}
					/>
					<Button
						disabled={create.isPending || !name.trim()}
						onClick={() => create.mutate()}
						type="button"
					>
						Adicionar
					</Button>
				</Card>
				{approvedCatalog.length === 0 ? (
					<p className="text-muted-foreground m-0 text-sm">Nenhum programa no catálogo.</p>
				) : (
					<Card className="divide-y p-0" variant="glass">
						{approvedCatalog.map(program => (
							<div
								className="flex items-center justify-between gap-3 px-4 py-3"
								key={program.id}
							>
								<span className="text-sm font-semibold">{program.name}</span>
								<span className="text-muted-foreground text-xs">
									{TYPE_LABELS[program.type]}
								</span>
							</div>
						))}
					</Card>
				)}
			</section>
		</AdminPageLayout>
	);
}
