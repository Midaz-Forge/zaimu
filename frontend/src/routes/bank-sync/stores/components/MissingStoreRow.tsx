import { useId, useState } from "react";
import { LuCheck, LuEyeOff } from "react-icons/lu";
import { StoreSelect } from "@/components/stores/StoreSelect";
import { AiSuggestionBadge } from "@/components/ui/AiSuggestionBadge";
import { Button } from "@/components/ui/Button";
import { Chip } from "@/components/ui/Chip";
import { FormField } from "@/components/ui/FormField";
import { PatternPositionSelect } from "@/components/ui/PatternPositionSelect";
import { useSaveStoreRule } from "@/hooks/use-bank-sync";
import type { AiStoreSuggestion, MissingStoreGroup } from "@/lib/api";
import { formatLocalDate } from "@/lib/date";
import { showToast } from "@/stores";
import {
	PATTERN_POSITIONS,
	type PatternPosition,
	patternPositionClause,
} from "../../../../../../shared/pattern-position";
import {
	defaultStorePosition,
	descriptionKey,
	literalPatternPositions,
	matchesStorePattern,
} from "../../../../../../shared/store-description";

const sources: Record<NonNullable<MissingStoreGroup["suggestion"]>["source"], string> = {
	CATALOG: "Nome parecido",
	HISTORY: "Compras anteriores",
	MARKETPLACE: "Padrão conhecido",
};
const purchasesLabel = (count: number) => (count === 1 ? "1 compra" : `${count} compras`);

export interface MissingStoreRowEntry {
	ai?: AiStoreSuggestion | null;
	group: MissingStoreGroup;
}

/**
 * A store and every description without a store it is suggested for, so one editable rule answers all of them: the
 * store's own name where it literally appears in the descriptions, else the description itself, exactly.
 */
export function MissingStoreRow({
	onStoreChange,
	rows,
	storeName,
}: {
	onStoreChange: (storeName: string) => void;
	rows: readonly MissingStoreRowEntry[];
	storeName: string;
}) {
	const patternId = useId();
	const save = useSaveStoreRule();
	const descriptions = rows.map(row => row.group.description);
	const literalPosition = defaultStorePosition(descriptions, storeName);
	const heaviest = rows.reduce((best, row) => (row.group.purchases > best.group.purchases ? row : best));
	const [pattern, setPattern] = useState(literalPosition ? storeName : heaviest.group.description);
	const [position, setPosition] = useState<PatternPosition>(literalPosition ?? "EXACT");
	const text = pattern.trim();
	// Only positions where the pattern literally matches a description make sense, e.g. "Steam" in "Pag*Steam"
	// fits at the end, never at the beginning.
	const available = literalPatternPositions(descriptions, text);
	const positions = PATTERN_POSITIONS.filter(item => item === position || available.includes(item));
	const covers = (group: MissingStoreGroup) =>
		text !== "" && matchesStorePattern(descriptionKey(group.description), text, position);
	const purchases = rows
		.filter(row => covers(row.group))
		.reduce((total, row) => total + row.group.purchases, 0);
	const ready = storeName !== "" && purchases > 0 && !save.isPending;
	const ignore = async () => {
		try {
			for (const row of rows)
				await save.mutateAsync({ description: row.group.description, storeName: null });
			showToast(rows.length === 1 ? "Descrição ignorada." : "Descrições ignoradas.", "info");
		} catch (error) {
			showToast(error instanceof Error ? error.message : "Não foi possível ignorar.", "negative");
		}
	};
	const accept = () =>
		save.mutate(
			{ description: text, position, storeName },
			{
				onSuccess: ({ purchases: filled }) =>
					showToast(`${storeName}: ${purchasesLabel(filled)}.`, "positive"),
			},
		);
	return (
		<li className="grid min-w-0 gap-3 rounded-xl border p-3">
			<div className="grid gap-2">
				{rows.map(row => (
					<div className="min-w-0 space-y-1.5" key={row.group.key}>
						<p className="font-medium break-words">{row.group.description}</p>
						<div className="text-muted-foreground flex flex-wrap items-center gap-2 text-sm">
							<span>
								{purchasesLabel(row.group.purchases)} · última em{" "}
								{formatLocalDate(row.group.lastDate)}
							</span>
							{row.group.suggestion ? (
								<Chip>{sources[row.group.suggestion.source]}</Chip>
							) : null}
							{!row.group.suggestion && row.ai ? (
								<>
									<AiSuggestionBadge />
									{row.ai.isNew ? <Chip tone="warning">Loja nova</Chip> : null}
								</>
							) : null}
							{rows.length > 1 && covers(row.group) ? (
								<Chip tone="positive">Coberta</Chip>
							) : null}
						</div>
					</div>
				))}
			</div>
			<p className="text-muted-foreground text-sm">
				{storeName === ""
					? "Escolha a loja para criar a regra."
					: text === ""
						? "Informe o padrão da descrição."
						: purchases === 0
							? "Nenhuma das descrições casa com esse padrão."
							: `A regra vale quando a descrição ${patternPositionClause(position, text)}.`}
			</p>
			<div className="grid gap-3 lg:grid-cols-[minmax(0,14rem)_minmax(0,1fr)_minmax(0,13rem)_auto] lg:items-end">
				<StoreSelect
					disabled={save.isPending}
					onValueChange={name => onStoreChange(name)}
					value={storeName}
				/>
				<FormField
					disabled={save.isPending || storeName === ""}
					id={patternId}
					label="Padrão da descrição"
					maxLength={200}
					name="store-rule-pattern"
					onChange={event => setPattern(event.currentTarget.value)}
					placeholder="Ex: Padaria Boa Vista"
					value={pattern}
				/>
				<PatternPositionSelect
					disabled={save.isPending || storeName === ""}
					onChange={setPosition}
					positions={positions}
					value={position}
				/>
				<div className="flex gap-2">
					<Button className="flex-1 cursor-pointer lg:flex-none" disabled={!ready} onClick={accept}>
						<LuCheck />
						Aceitar
					</Button>
					<Button
						className="flex-1 cursor-pointer lg:flex-none"
						disabled={save.isPending}
						onClick={() => void ignore()}
						variant="outline"
					>
						<LuEyeOff />
						Ignorar
					</Button>
				</div>
			</div>
		</li>
	);
}
