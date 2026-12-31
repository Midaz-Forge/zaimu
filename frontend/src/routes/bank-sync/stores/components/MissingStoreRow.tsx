import { useState } from "react";
import { LuCheck, LuEyeOff } from "react-icons/lu";
import { StoreSelect } from "@/components/stores/StoreSelect";
import { AiSuggestionBadge } from "@/components/ui/AiSuggestionBadge";
import { Button } from "@/components/ui/Button";
import { Chip } from "@/components/ui/Chip";
import { PatternPositionSelect } from "@/components/ui/PatternPositionSelect";
import { useSaveStoreRule } from "@/hooks/use-bank-sync";
import type { AiStoreSuggestion, MissingStoreGroup } from "@/lib/api";
import { formatLocalDate } from "@/lib/date";
import { showToast } from "@/stores";
import {
	DEFAULT_PATTERN_POSITION,
	type PatternPosition,
	patternPositionClause,
} from "../../../../../../shared/pattern-position";
import { descriptionKey, matchesStorePattern } from "../../../../../../shared/store-description";

const sources: Record<NonNullable<MissingStoreGroup["suggestion"]>["source"], string> = {
	CATALOG: "Nome parecido",
	HISTORY: "Compras anteriores",
	MARKETPLACE: "Padrão conhecido",
};
const purchasesLabel = (count: number) => (count === 1 ? "1 compra" : `${count} compras`);

/** One bank description without a store: the suggested store can be changed before it becomes a rule. */
export function MissingStoreRow({ ai, group }: { ai?: AiStoreSuggestion | null; group: MissingStoreGroup }) {
	const [choice, setChoice] = useState<string | null>(null);
	const [positionChoice, setPositionChoice] = useState<PatternPosition | null>(null);
	const save = useSaveStoreRule();
	const suggested = group.suggestion?.storeName ?? ai?.storeName ?? "";
	const storeName = choice ?? suggested;
	const naturalStarts =
		Boolean(storeName) && matchesStorePattern(descriptionKey(group.description), storeName, "STARTS");
	const position = positionChoice ?? (naturalStarts ? "STARTS" : DEFAULT_PATTERN_POSITION);
	const covered = naturalStarts && positionChoice === null ? storeName : group.description;
	const submit = (store: string | null) =>
		save.mutate(
			{
				description: group.description,
				...(store && positionChoice ? { position: positionChoice } : {}),
				storeName: store,
			},
			{
				onSuccess: ({ purchases }) =>
					showToast(
						store ? `${store}: ${purchasesLabel(purchases)}.` : "Descrição ignorada.",
						store ? "positive" : "info",
					),
			},
		);
	return (
		<li className="grid min-w-0 gap-3 rounded-xl border p-3 lg:grid-cols-[minmax(0,1fr)_minmax(0,14rem)_minmax(0,13rem)_auto] lg:items-end">
			<div className="min-w-0 space-y-1.5 lg:self-center">
				<p className="font-medium break-words">{group.description}</p>
				<div className="text-muted-foreground flex flex-wrap items-center gap-2 text-sm">
					<span>
						{purchasesLabel(group.purchases)} · última em {formatLocalDate(group.lastDate)}
					</span>
					{choice === null && group.suggestion ? (
						<Chip>{sources[group.suggestion.source]}</Chip>
					) : null}
					{choice === null && !group.suggestion && ai ? (
						<>
							<AiSuggestionBadge />
							{ai.isNew ? <Chip tone="warning">Loja nova</Chip> : null}
						</>
					) : null}
				</div>
				<p className="text-muted-foreground text-sm">
					{!storeName
						? "Escolha a loja para criar a regra."
						: `A regra vale quando a descrição ${patternPositionClause(position, covered)}.`}
				</p>
			</div>
			<StoreSelect disabled={save.isPending} onValueChange={setChoice} value={storeName} />
			<PatternPositionSelect
				disabled={save.isPending || !storeName}
				onChange={setPositionChoice}
				value={position}
			/>
			<div className="flex gap-2">
				<Button
					className="flex-1 cursor-pointer lg:flex-none"
					disabled={!storeName || save.isPending}
					onClick={() => submit(storeName)}
				>
					<LuCheck />
					Aceitar
				</Button>
				<Button
					className="flex-1 cursor-pointer lg:flex-none"
					disabled={save.isPending}
					onClick={() => submit(null)}
					variant="outline"
				>
					<LuEyeOff />
					Ignorar
				</Button>
			</div>
		</li>
	);
}
