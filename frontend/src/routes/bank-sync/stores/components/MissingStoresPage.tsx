import { useState } from "react";
import { LuPlus, LuSparkles, LuStore } from "react-icons/lu";
import { ActionGroup } from "@/components/ui/ActionGroup";
import { Button } from "@/components/ui/Button";
import { EmptyState } from "@/components/ui/EmptyState";
import { Skeleton } from "@/components/ui/Skeleton";
import { useMissingStores } from "@/hooks/use-bank-sync";
import { BankSyncLayout } from "@/routes/bank-sync/components";
import { descriptionKey } from "../../../../../../shared/store-description";
import { MissingStoreRow, type MissingStoreRowEntry } from "./MissingStoreRow";
import { StorePatternDialog } from "./StorePatternDialog";
import { StoreRulesSection } from "./StoreRulesSection";
import { useAiStoreSuggestions } from "./use-ai-store-suggestions";

const layout = {
	backTo: "/bank-sync",
	description:
		"Compras de cartão em que o banco não informou a loja. Aceitar preenche as compras sem loja e cria uma regra para as próximas.",
	title: "Lojas não identificadas",
} as const;

export function MissingStoresPage() {
	const query = useMissingStores();
	const [creating, setCreating] = useState(false);
	const [choices, setChoices] = useState<ReadonlyMap<string, string>>(new Map());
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
	const cards = new Map<string, { rows: MissingStoreRowEntry[]; storeName: string }>();
	for (const group of groups) {
		const answer = ai.answers.get(group.key);
		const storeName = choices.get(group.key) ?? group.suggestion?.storeName ?? answer?.storeName ?? "";
		const id = storeName === "" ? `key:${group.key}` : `store:${descriptionKey(storeName)}`;
		const card = cards.get(id) ?? { rows: [], storeName };
		card.rows.push({ ai: answer, group });
		cards.set(id, card);
	}
	const choose = (rows: readonly MissingStoreRowEntry[], storeName: string) =>
		setChoices(current => {
			const next = new Map(current);
			for (const row of rows) next.set(row.group.key, storeName);
			return next;
		});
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
					{[...cards].map(([id, card]) => (
						<MissingStoreRow
							key={id}
							onStoreChange={name => choose(card.rows, name)}
							rows={card.rows}
							storeName={card.storeName}
						/>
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
