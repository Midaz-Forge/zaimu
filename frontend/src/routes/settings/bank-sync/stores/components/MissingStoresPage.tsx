import { useState } from "react";
import { LuPlus, LuSparkles, LuStore } from "react-icons/lu";
import { ActionGroup } from "@/components/ui/ActionGroup";
import { Button } from "@/components/ui/Button";
import { EmptyState } from "@/components/ui/EmptyState";
import { Skeleton } from "@/components/ui/Skeleton";
import { useMissingStores } from "@/hooks/use-bank-sync";
import { BankSyncLayout } from "@/routes/settings/bank-sync/components";
import { MissingStoreRow } from "./MissingStoreRow";
import { StorePatternDialog } from "./StorePatternDialog";
import { StoreRulesSection } from "./StoreRulesSection";
import { useAiStoreSuggestions } from "./use-ai-store-suggestions";

const layout = {
	backTo: "/settings/bank-sync",
	description:
		"Compras de cartão em que o banco não informou a loja. Aceitar preenche as compras sem loja e cria uma regra para as próximas.",
	title: "Lojas não identificadas",
} as const;

export function MissingStoresPage() {
	const query = useMissingStores();
	const [creating, setCreating] = useState(false);
	const ai = useAiStoreSuggestions(query.data?.groups ?? []);
	if (query.isPending)
		return (
			<BankSyncLayout {...layout}>
				<div className="grid gap-3">
					{["a", "b", "c", "d"].map(row => (
						<Skeleton className="h-44 rounded-xl lg:h-20" key={row} />
					))}
				</div>
			</BankSyncLayout>
		);
	if (query.isError)
		return (
			<BankSyncLayout {...layout}>
				<p role="alert">{query.error.message}</p>
				<ActionGroup>
					<Button onClick={() => void query.refetch()} variant="outline">
						Tentar novamente
					</Button>
				</ActionGroup>
			</BankSyncLayout>
		);
	const { groups, rules } = query.data;
	return (
		<BankSyncLayout {...layout}>
			<ActionGroup>
				{ai.canAsk && (
					<Button
						className="cursor-pointer"
						disabled={ai.isPending}
						onClick={ai.ask}
						variant="outline"
					>
						<LuSparkles />
						{ai.isPending ? "Consultando a IA…" : "Sugerir com IA"}
					</Button>
				)}
				<Button className="cursor-pointer" onClick={() => setCreating(true)} variant="outline">
					<LuPlus />
					Criar regra
				</Button>
			</ActionGroup>
			<StorePatternDialog groups={groups} onOpenChange={setCreating} open={creating} />
			{groups.length ? (
				<ul aria-label="Lojas não identificadas" className="grid gap-3">
					{groups.map(group => (
						<MissingStoreRow ai={ai.answers.get(group.key)} group={group} key={group.key} />
					))}
				</ul>
			) : (
				<EmptyState
					description="Todas as compras sincronizadas têm loja ou foram ignoradas."
					icon={<LuStore />}
					title="Nada a identificar"
				/>
			)}
			<StoreRulesSection rules={rules} />
		</BankSyncLayout>
	);
}
