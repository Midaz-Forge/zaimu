import { useState } from "react";
import { StoreSelect } from "@/components/stores/StoreSelect";
import { Button } from "@/components/ui/Button";
import {
	Dialog,
	DialogBody,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from "@/components/ui/Dialog";
import { FormField } from "@/components/ui/FormField";
import { PatternPositionSelect } from "@/components/ui/PatternPositionSelect";
import { useSaveStoreRule } from "@/hooks/use-bank-sync";
import { useDebouncedInput } from "@/hooks/use-debounced-input";
import type { MissingStoreGroup } from "@/lib/api";
import { showToast } from "@/stores";
import { DEFAULT_PATTERN_POSITION, type PatternPosition } from "../../../../../../shared/pattern-position";
import {
	descriptionKey,
	isUsablePattern,
	matchesStorePattern,
} from "../../../../../../shared/store-description";

const EXAMPLES = 3;
const purchasesLabel = (count: number) => (count === 1 ? "1 compra" : `${count} compras`);

/** What a pattern would fill now, so the user sees its reach before creating the rule. */
function preview(groups: readonly MissingStoreGroup[], pattern: string, position: PatternPosition) {
	const matches = groups.filter(group =>
		matchesStorePattern(descriptionKey(group.description), pattern, position),
	);
	if (!matches.length)
		return "Nenhuma compra sem loja casa com esse padrão. A regra valerá para as próximas.";
	const examples = matches.slice(0, EXAMPLES).map(group => group.description);
	const hidden = matches.length - examples.length;
	const purchases = matches.reduce((total, group) => total + group.purchases, 0);
	return `${purchasesLabel(purchases)} sem loja: ${examples.join(", ")}${hidden ? ` e mais ${hidden}` : ""}.`;
}

function StorePatternForm({
	groups,
	onClose,
}: {
	groups: readonly MissingStoreGroup[];
	onClose: () => void;
}) {
	const [text, setText] = useDebouncedInput("", () => undefined);
	const [storeName, setStoreName] = useState("");
	const [position, setPosition] = useState<PatternPosition>(DEFAULT_PATTERN_POSITION);
	const save = useSaveStoreRule();
	const usable = isUsablePattern(text);
	const ready = usable && storeName !== "" && !save.isPending;
	return (
		<form
			className="contents"
			onSubmit={event => {
				event.preventDefault();
				event.stopPropagation();
				if (!ready) return;
				save.mutate(
					{ description: text.trim(), pattern: true, position, storeName },
					{
						onSuccess: ({ purchases, suggested }) => {
							showToast(
								`${storeName}: ${purchasesLabel(purchases)}.${suggested ? " Sugestão enviada para revisão." : ""}`,
								"positive",
							);
							onClose();
						},
					},
				);
			}}
		>
			<DialogBody>
				<div className="grid gap-4">
					<FormField
						description={usable ? preview(groups, text, position) : undefined}
						error={
							text.trim() && !usable
								? "Amplo demais: use o trecho que identifica a loja, não só o da maquininha."
								: undefined
						}
						id="store-pattern"
						label="Padrão da descrição"
						maxLength={200}
						name="store-pattern"
						onChange={event => setText(event.currentTarget.value)}
						placeholder="Ex: Ifd*"
						required
						type="text"
						value={text}
					/>
					<PatternPositionSelect
						disabled={save.isPending}
						onChange={setPosition}
						value={position}
					/>
					<StoreSelect
						disabled={save.isPending}
						onValueChange={setStoreName}
						required
						value={storeName}
					/>
				</div>
			</DialogBody>
			<DialogFooter>
				<Button disabled={save.isPending} onClick={onClose} type="button" variant="outline">
					Descartar
				</Button>
				<Button disabled={!ready} type="submit">
					Criar regra
				</Button>
			</DialogFooter>
		</form>
	);
}

/** A pattern the user noticed ("Ifd*") becomes one rule for all of it and a suggestion for everybody. */
export function StorePatternDialog({
	groups,
	onOpenChange,
	open,
}: {
	groups: readonly MissingStoreGroup[];
	onOpenChange: (open: boolean) => void;
	open: boolean;
}) {
	return (
		<Dialog onOpenChange={onOpenChange} open={open}>
			<DialogContent>
				<DialogHeader>
					<DialogTitle>Criar regra por padrão</DialogTitle>
					<DialogDescription>
						Suas compras sem loja que casam com o padrão na posição escolhida são preenchidas
						agora. Para os demais usuários, a regra vale depois que um admin aprovar.
					</DialogDescription>
				</DialogHeader>
				{open && <StorePatternForm groups={groups} onClose={() => onOpenChange(false)} />}
			</DialogContent>
		</Dialog>
	);
}
