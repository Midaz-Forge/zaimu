import { useMutation } from "@tanstack/react-query";
import { useState } from "react";
import { Button } from "@/components/ui/Button";
import { ChoiceGroup } from "@/components/ui/ChoiceGroup";
import { DialogBody, DialogFooter } from "@/components/ui/Dialog";
import { FormField } from "@/components/ui/FormField";
import { useDebouncedInput } from "@/hooks/use-debounced-input";
import { dataService } from "@/lib/dataService";
import { showToast } from "@/stores";
import { StoreSelect } from "./StoreSelect";

type EditKind = "MERGE" | "UPDATE";

export function StoreEditForm({
	mode,
	onClose,
	storeName,
}: {
	mode: "admin" | "suggest";
	onClose: () => void;
	storeName: string;
}) {
	const [kind, setKind] = useState<EditKind>("UPDATE");
	const [name, setName] = useDebouncedInput(storeName, () => undefined);
	const [target, setTarget] = useState("");
	const save = useMutation({
		meta: { cacheOperations: ["store", "storeReview"] },
		mutationFn: async () => {
			const store = await dataService.stores.findByName(storeName);
			if (!store)
				throw new Error("Esta loja ainda não está no catálogo. Adicione-a pelo + do seletor.");
			const body =
				kind === "UPDATE"
					? { kind, name: name.trim() }
					: { kind, targetId: (await dataService.stores.findByName(target))?.id };
			return mode === "admin"
				? dataService.stores.edit(store.id, body)
				: dataService.stores.suggestEdit(store.id, body);
		},
		onError: error => showToast(error.message, "negative"),
		onSuccess: () => {
			showToast(
				mode === "admin" ? "Loja atualizada" : "Sugestão enviada. Um admin vai revisar.",
				"positive",
			);
			onClose();
		},
	});
	const ready =
		kind === "UPDATE" ? name.trim() && name.trim() !== storeName : target && target !== storeName;
	return (
		<form
			className="contents"
			onSubmit={event => {
				event.preventDefault();
				event.stopPropagation();
				if (ready && !save.isPending) save.mutate();
			}}
		>
			<DialogBody>
				<div className="grid gap-4">
					<ChoiceGroup
						label="O que mudar"
						onValueChange={setKind}
						options={[
							{ label: "Corrigir o nome", value: "UPDATE" },
							{ label: "Juntar a outra loja", value: "MERGE" },
						]}
						value={kind}
					/>
					{kind === "UPDATE" ? (
						<FormField
							id="store-edit-name"
							label="Nome da loja"
							maxLength={200}
							name="store-name"
							onChange={event => setName(event.currentTarget.value)}
							placeholder="Ex: OLX"
							required
							type="text"
							value={name}
						/>
					) : (
						<StoreSelect label="Loja que permanece" onValueChange={setTarget} value={target} />
					)}
				</div>
			</DialogBody>
			<DialogFooter>
				<Button disabled={save.isPending} onClick={onClose} type="button" variant="outline">
					Descartar
				</Button>
				<Button disabled={save.isPending || !ready} type="submit">
					{mode === "admin" ? "Salvar" : "Enviar sugestão"}
				</Button>
			</DialogFooter>
		</form>
	);
}
