import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/Dialog";
import { StoreEditForm } from "./StoreEditForm";

/** Renames a global store or joins it to another: a suggestion for users, applied at once by an administrator. */
export function StoreEditDialog({
	mode,
	onOpenChange,
	open,
	storeName,
}: {
	mode: "admin" | "suggest";
	onOpenChange: (open: boolean) => void;
	open: boolean;
	storeName: string;
}) {
	return (
		<Dialog onOpenChange={onOpenChange} open={open}>
			<DialogContent>
				<DialogHeader>
					<DialogTitle>
						{mode === "admin" ? "Editar loja" : "Sugerir alteração"} - {storeName}
					</DialogTitle>
					<DialogDescription>
						{mode === "admin"
							? "A mudança vale para todos assim que for salva. Lançamentos já registrados mantêm o nome que têm."
							: "As lojas são compartilhadas por todos. Um admin revisa a sugestão, e lançamentos já registrados mantêm o nome que têm."}
					</DialogDescription>
				</DialogHeader>
				{open && (
					<StoreEditForm mode={mode} onClose={() => onOpenChange(false)} storeName={storeName} />
				)}
			</DialogContent>
		</Dialog>
	);
}
