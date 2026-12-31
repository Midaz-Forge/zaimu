import { useEffect } from "react";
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
import { Input } from "@/components/ui/Input";
import { useContactAction } from "@/hooks/use-contacts";
import { useDebouncedInput } from "@/hooks/use-debounced-input";
import { toast } from "@/lib/toast";

/** The private nickname for a contact; it follows the debt person's name when both share a debt. */
export function EditContactDialog({
	contactId,
	name,
	onOpenChange,
	open,
}: {
	contactId: string;
	name: string;
	onOpenChange: (open: boolean) => void;
	open: boolean;
}) {
	const action = useContactAction();
	const [alias, setAlias] = useDebouncedInput(name, () => undefined);
	useEffect(() => {
		if (open) setAlias(name);
	}, [open, name, setAlias]);
	return (
		<Dialog onOpenChange={next => !action.isPending && onOpenChange(next)} open={open}>
			<DialogContent className="sm:max-w-md">
				<DialogHeader>
					<DialogTitle>Editar apelido</DialogTitle>
					<DialogDescription>
						Só você vê este apelido. Deixe vazio para usar o nome da conta. Com uma dívida
						compartilhada, ele também altera o nome da pessoa nas dívidas.
					</DialogDescription>
				</DialogHeader>
				<form
					onSubmit={event => {
						event.preventDefault();
						const raw = String(new FormData(event.currentTarget).get("contact-alias") ?? alias);
						action.mutate(
							{ id: contactId, kind: "rename", name: raw.trim() ? raw : null },
							{
								onError: error =>
									toast.error(error.message || "Não foi possível salvar o apelido."),
								onSuccess: () => {
									toast.success("Apelido atualizado.");
									onOpenChange(false);
								},
							},
						);
					}}
				>
					<DialogBody>
						<label className="grid gap-2 font-medium" htmlFor="contact-alias">
							<span>Apelido</span>
							<Input
								autoComplete="off"
								id="contact-alias"
								name="contact-alias"
								onChange={event => setAlias(event.currentTarget.value)}
								placeholder="Ex: Betto"
								value={alias}
							/>
						</label>
					</DialogBody>
					<DialogFooter>
						<Button
							disabled={action.isPending}
							onClick={() => onOpenChange(false)}
							type="button"
							variant="outline"
						>
							Descartar
						</Button>
						<Button disabled={action.isPending} type="submit">
							Salvar
						</Button>
					</DialogFooter>
				</form>
			</DialogContent>
		</Dialog>
	);
}
