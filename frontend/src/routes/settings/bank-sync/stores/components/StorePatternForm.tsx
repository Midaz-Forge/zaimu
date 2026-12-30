import { useState } from "react";
import { LuWandSparkles } from "react-icons/lu";
import { StoreSelect } from "@/components/stores/StoreSelect";
import { ActionGroup } from "@/components/ui/ActionGroup";
import { Button } from "@/components/ui/Button";
import { CheckboxField } from "@/components/ui/CheckboxField";
import { FormField } from "@/components/ui/FormField";
import { FormSection } from "@/components/ui/FormSection";
import { useSaveStoreRule } from "@/hooks/use-bank-sync";
import { useDebouncedInput } from "@/hooks/use-debounced-input";
import type { MissingStoreGroup } from "@/lib/api";
import { showToast } from "@/stores";
import {
	descriptionKey,
	isUsablePattern,
	startsWithStoreName,
} from "../../../../../../../shared/store-description";

const EXAMPLES = 3;

/** A beginning the user noticed ("Ifd*") becomes one rule for all of it, and optionally a suggestion for everybody. */
export function StorePatternForm({ groups }: { groups: readonly MissingStoreGroup[] }) {
	const [pattern, setPattern] = useState("");
	const [text, setText] = useDebouncedInput(pattern, setPattern);
	const [storeName, setStoreName] = useState("");
	const [share, setShare] = useState(true);
	const save = useSaveStoreRule();
	const usable = isUsablePattern(text);
	const matches = usable
		? groups.filter(group => startsWithStoreName(descriptionKey(group.description), text))
		: [];
	const purchases = matches.reduce((total, group) => total + group.purchases, 0);
	const preview = !text.trim()
		? "Informe só o começo que se repete. O asterisco é opcional."
		: matches.length
			? `${purchases === 1 ? "1 compra" : `${purchases} compras`} sem loja: ${matches
					.slice(0, EXAMPLES)
					.map(group => group.description)
					.join(", ")}${matches.length > EXAMPLES ? ` e mais ${matches.length - EXAMPLES}` : ""}.`
			: "Nenhuma compra sem loja começa assim. A regra valerá para as próximas.";
	return (
		<FormSection
			summary="Notou um começo que se repete, como Ifd*? Preencha todas de uma vez."
			title="Criar regra por padrão"
		>
			<form
				className="grid gap-4"
				onSubmit={event => {
					event.preventDefault();
					if (!usable || !storeName || save.isPending) return;
					save.mutate(
						{ description: text.trim(), pattern: true, share, storeName },
						{
							onSuccess: result => {
								showToast(
									`${storeName}: ${result.purchases === 1 ? "1 compra" : `${result.purchases} compras`}.${share ? " Sugestão enviada para revisão." : ""}`,
									"positive",
								);
								setPattern("");
								setText("");
								setStoreName("");
							},
						},
					);
				}}
			>
				<div className="grid gap-4 lg:grid-cols-2">
					<FormField
						description={preview}
						error={
							text.trim() && !usable
								? "Amplo demais: use o começo que identifica a loja, não só o da maquininha."
								: undefined
						}
						id="store-pattern"
						label="Descrição começa com"
						maxLength={200}
						name="store-pattern"
						onChange={event => setText(event.currentTarget.value)}
						placeholder="Ex: Ifd*"
						required
						type="text"
						value={text}
					/>
					<StoreSelect
						disabled={save.isPending}
						onValueChange={setStoreName}
						required
						value={storeName}
					/>
				</div>
				<CheckboxField
					align="start"
					checkboxProps={{ checked: share, onCheckedChange: checked => setShare(checked === true) }}
				>
					Sugerir para todos os usuários. Suas compras são preenchidas agora; para os demais, só
					depois que um admin aprovar.
				</CheckboxField>
				<ActionGroup>
					<Button disabled={!usable || !storeName || save.isPending} type="submit">
						<LuWandSparkles />
						Criar regra
					</Button>
				</ActionGroup>
			</form>
		</FormSection>
	);
}
