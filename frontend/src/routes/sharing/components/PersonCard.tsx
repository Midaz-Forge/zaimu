import { useState } from "react";
import { LuShare2, LuUserMinus } from "react-icons/lu";
import { AppBadge } from "@/components/ui/AppBadge";
import { Button } from "@/components/ui/Button";
import { ConfirmActionButton } from "@/components/ui/ConfirmActionButton";
import { useContactAction } from "@/hooks/use-contacts";
import { toast } from "@/lib/toast";
import type { AssociatedPerson } from "./people";
import { ShareDialog } from "./ShareDialog";
import { ShareSection } from "./ShareSection";

/** An associated person: the association itself and, when there is any, what each one shares with the other. */
export function PersonCard({ person }: { person: AssociatedPerson }) {
	const action = useContactAction();
	const [sharing, setSharing] = useState(false);
	const { contact, incoming, outgoing } = person;
	const accepted = contact?.status === "ACCEPTED";
	const invited = contact?.status === "PENDING" && contact.direction === "RECEIVED";
	const run = (kind: "accept" | "decline" | "remove", success: string) =>
		contact &&
		action.mutate(
			{ id: contact.id, kind },
			{
				onError: error => toast.error(error.message || "Não foi possível concluir a ação."),
				onSuccess: () => toast.success(success),
			},
		);
	return (
		<li className="border-border bg-card grid min-w-0 gap-3 rounded-2xl border p-4">
			<div className="flex flex-wrap items-start justify-between gap-2">
				<div className="min-w-0">
					<p className="truncate font-semibold">{person.name}</p>
					<p className="text-muted-foreground truncate text-xs">{person.email}</p>
				</div>
				<AppBadge variant={accepted ? "default" : "outline"}>
					{accepted ? "Associação ativa" : "Convite pendente"}
				</AppBadge>
			</div>
			{invited ? (
				<p className="text-muted-foreground text-sm">
					Ao aceitar, vocês podem registrar transferências um para o outro. Nenhum dado é
					compartilhado.
				</p>
			) : null}
			{incoming ? <ShareSection direction="in" share={incoming} /> : null}
			{outgoing ? <ShareSection direction="out" share={outgoing} /> : null}
			{accepted && !incoming && !outgoing ? (
				<p className="text-muted-foreground text-sm">Vocês não compartilham dados.</p>
			) : null}
			{contact ? (
				<div className="flex flex-wrap gap-2">
					{invited ? (
						<>
							<Button
								disabled={action.isPending}
								onClick={() => run("accept", `Você e ${person.name} estão associados.`)}
								size="sm"
							>
								Aceitar
							</Button>
							<Button
								disabled={action.isPending}
								onClick={() => run("decline", "Convite recusado.")}
								size="sm"
								variant="outline"
							>
								Recusar
							</Button>
						</>
					) : (
						<>
							{accepted && !outgoing ? (
								<Button onClick={() => setSharing(true)} size="sm" variant="outline">
									<LuShare2 /> Compartilhar meus dados
								</Button>
							) : null}
							<ConfirmActionButton
								confirmation={
									accepted
										? "Os compartilhamentos entre vocês também terminam. Confirmar?"
										: "Cancelar este convite?"
								}
								disabled={action.isPending}
								onConfirm={() =>
									run("remove", accepted ? "Associação encerrada." : "Convite cancelado.")
								}
								size="sm"
								variant="outline"
							>
								<LuUserMinus /> {accepted ? "Desassociar" : "Cancelar convite"}
							</ConfirmActionButton>
						</>
					)}
				</div>
			) : null}
			{sharing ? (
				<ShareDialog
					onOpenChange={setSharing}
					open={sharing}
					person={{ email: person.email, name: person.name }}
				/>
			) : null}
		</li>
	);
}
