import { type ReactNode, useState } from "react";
import {
	InstitutionForm,
	type InstitutionFormSource,
	isReservedInstitution,
} from "@/components/institution-form";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogHeader,
	DialogTitle,
	DialogTrigger,
} from "@/components/ui/Dialog";

/** Admin dialog around the shared institution form; edits publish immediately (a reserved one is confirmed). */
export function InstitutionFormDialog({
	institution,
	trigger,
}: {
	institution?: InstitutionFormSource;
	trigger: ReactNode;
}) {
	const [open, setOpen] = useState(false);
	const reserved = isReservedInstitution(institution);
	return (
		<Dialog onOpenChange={setOpen} open={open}>
			<DialogTrigger asChild>{trigger}</DialogTrigger>
			<DialogContent className="sm:max-w-3xl">
				<DialogHeader>
					<DialogTitle>
						{institution
							? `${reserved ? "Revisar" : "Configurar"} instituição - ${institution.name}`
							: "Criar instituição"}
					</DialogTitle>
					<DialogDescription>
						{reserved
							? "Ajuste o nome e informe só as regras que conhece; as demais seguem o padrão. Ao confirmar, a instituição passa a aparecer nos seletores."
							: "Nome, países, fechamento de fatura, regras de cartão, perfis e políticas de rendimento em uma única edição, publicada ao salvar."}
					</DialogDescription>
				</DialogHeader>
				{open && (
					<InstitutionForm institution={institution} mode="admin" onClose={() => setOpen(false)} />
				)}
			</DialogContent>
		</Dialog>
	);
}
