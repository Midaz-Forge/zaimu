import { useMutation, useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { TagPicker } from "@/components/tags";
import { Button } from "@/components/ui/Button";
import { ChoiceGroup } from "@/components/ui/ChoiceGroup";
import { DialogBody, DialogFooter } from "@/components/ui/Dialog";
import { FormField } from "@/components/ui/FormField";
import { Skeleton } from "@/components/ui/Skeleton";
import { useDebouncedInput } from "@/hooks/use-debounced-input";
import { dataService } from "@/lib/dataService";
import { queryKeys, useCacheIdentity } from "@/lib/query-cache";
import { showToast } from "@/stores";
import { StoreSelect } from "./StoreSelect";

type EditKind = "MERGE" | "TAGS" | "UPDATE";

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
	const identity = useCacheIdentity();
	const current = useQuery({
		enabled: identity !== null,
		queryFn: async () => (await dataService.stores.findByName(storeName)) ?? null,
		queryKey: [...queryKeys.stores.all(identity!), "byName", storeName],
	});
	const currentTags = current.data?.tags ?? [];
	const [chosenTags, setTags] = useState<string[]>();
	const tags = chosenTags ?? currentTags;
	const save = useMutation({
		meta: { cacheOperations: ["store", "storeReview"] },
		mutationFn: async () => {
			const store = await dataService.stores.findByName(storeName);
			if (!store)
				throw new Error("Esta loja ainda não está no catálogo. Adicione-a pelo + do seletor.");
			const body =
				kind === "UPDATE"
					? { kind, name: name.trim() }
					: kind === "TAGS"
						? { kind, tags }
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
	const ready = {
		MERGE: target && target !== storeName,
		TAGS:
			current.isSuccess &&
			(tags.length !== currentTags.length || tags.some(tag => !currentTags.includes(tag))),
		UPDATE: name.trim() && name.trim() !== storeName,
	}[kind];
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
							{ label: "Definir tags", value: "TAGS" },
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
					) : kind === "TAGS" ? (
						current.isPending ? (
							<Skeleton className="h-16 w-full rounded-xl" />
						) : current.isError ? (
							<p role="alert">{current.error.message}</p>
						) : (
							<div className="grid gap-2">
								<TagPicker onValueChange={setTags} value={tags} />
								<p className="text-muted-foreground text-xs">
									Lançamentos novos desta loja recebem essas tags. Os já registrados não
									mudam.
								</p>
							</div>
						)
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
