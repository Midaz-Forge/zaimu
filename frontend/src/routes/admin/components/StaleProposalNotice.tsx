import { type ReactNode, useState } from "react";
import { LuCheck, LuGitCompare, LuTriangleAlert } from "react-icons/lu";
import { Button } from "@/components/ui/Button";
import { Callout } from "@/components/ui/Callout";
import { Dialog } from "@/components/ui/Dialog";
import {
	glassDialogBody,
	GlassDialogContent,
	GlassDialogFooter,
	GlassDialogHeader,
} from "@/components/ui/GlassDialog";
import { ScrollArea } from "@/components/ui/ScrollArea";

/** Warns that the reviewed entity changed after a proposal; confirming the comparison dismisses it. */
export function StaleProposalNotice({
	children,
	onConfirm,
	version,
}: {
	/** The comparison, mounted only while the dialog is open. */
	children: ReactNode;
	onConfirm: () => void;
	version: number;
}) {
	const [open, setOpen] = useState(false);
	return (
		<>
			<Callout tone="warning">
				<LuTriangleAlert aria-hidden="true" />
				<span className="min-w-0 flex-1 basis-48">
					Versão alterada após proposta. Confira diferenças antes da publicação.
				</span>
				<Button onClick={() => setOpen(true)} type="button" variant="outline">
					<LuGitCompare />
					Comparar alterações
				</Button>
			</Callout>
			<Dialog onOpenChange={setOpen} open={open}>
				<GlassDialogContent width={640}>
					<GlassDialogHeader
						description="Confirme para liberar a publicação sobre a versão atual."
						title="Comparar alterações"
					/>
					<ScrollArea className="min-h-0 flex-1">
						<div className={glassDialogBody}>{children}</div>
					</ScrollArea>
					<GlassDialogFooter>
						<Button onClick={() => setOpen(false)} type="button" variant="outline">
							Cancelar
						</Button>
						<Button onClick={onConfirm} type="button">
							<LuCheck />
							Conferi versão {version}
						</Button>
					</GlassDialogFooter>
				</GlassDialogContent>
			</Dialog>
		</>
	);
}
