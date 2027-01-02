import { useState } from "react";
import { LuPencil, LuUserMinus } from "react-icons/lu";
import { AppBadge } from "@/components/ui/AppBadge";
import { Button } from "@/components/ui/Button";
import { ConfirmActionButton } from "@/components/ui/ConfirmActionButton";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/Tooltip";
import { useContactAction, useDebtConnectionAction } from "@/hooks/use-contacts";
import { toast } from "@/lib/toast";
import { EditContactDialog } from "./EditContactDialog";
import type { AssociatedPerson } from "./people";
import { PersonRow } from "./PersonRow";
import { ShareRow } from "./ShareRow";

/** A contact and, once accepted, what each one shares with the other. */
export function PersonCard({ person }: { person: AssociatedPerson }) {
	const action = useContactAction();
	const debtAction = useDebtConnectionAction();
	const { contact, incoming, outgoing } = person;
	const accepted = contact?.status === "ACCEPTED";
	const invited = contact?.status === "PENDING" && contact.direction === "RECEIVED";
	const [editing, setEditing] = useState(false);
	const run = (kind: "accept" | "decline" | "remove", success: string) =>
		contact &&
		action.mutate(
			{ id: contact.id, kind },
			{
				onError: error => toast.error(error.message || "Não foi possível concluir a ação."),
				onSuccess: () => toast.success(success),
			},
		);
	const runDebt = (debt: Parameters<typeof debtAction.mutate>[0], success: string) =>
		debtAction.mutate(debt, {
			onError: error => toast.error(error.message || "Não foi possível concluir a ação de dívida."),
			onSuccess: () => toast.success(success),
		});
	return (
		<li className="border-border bg-card grid min-w-0 gap-3 rounded-2xl border p-4">
			<div className="flex items-start justify-between gap-3">
				<div className="min-w-0">
					<p className="truncate font-semibold">{person.name}</p>
					<p className="text-muted-foreground truncate text-xs">{person.email}</p>
				</div>
				<div className="flex shrink-0 flex-wrap items-center justify-end gap-2">
					{accepted ? null : <AppBadge variant="outline">Convite pendente</AppBadge>}
					{contact && accepted ? (
						<Tooltip>
							<TooltipTrigger asChild>
								<Button
									aria-label={`Editar apelido de ${person.name}`}
									onClick={() => setEditing(true)}
									size="icon-sm"
									variant="outline"
								>
									<LuPencil />
								</Button>
							</TooltipTrigger>
							<TooltipContent>Editar apelido</TooltipContent>
						</Tooltip>
					) : null}
					{contact && !invited ? (
						<ConfirmActionButton
							confirmation={
								accepted
									? "Os compartilhamentos e a sincronização de dívidas entre vocês também terminam; o histórico de dívidas permanece. Confirmar?"
									: "Cancelar este convite?"
							}
							disabled={action.isPending}
							onConfirm={() =>
								run("remove", accepted ? "Conhecido removido." : "Convite cancelado.")
							}
							size="sm"
							variant="outline"
						>
							<LuUserMinus /> {accepted ? "Remover" : "Cancelar convite"}
						</ConfirmActionButton>
					) : null}
				</div>
			</div>
			{invited ? (
				<>
					<p className="text-muted-foreground text-sm">
						Ao aceitar, vocês podem registrar transferências um para o outro, e a sincronização
						bancária reconhece as que fizerem entre si. Nenhum outro dado é compartilhado.
					</p>
					<div className="flex flex-wrap gap-2">
						<Button
							disabled={action.isPending}
							onClick={() => run("accept", `${person.name} agora está nos seus conhecidos.`)}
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
					</div>
				</>
			) : null}
			{accepted || incoming || outgoing ? (
				<dl className="m-0 grid min-w-0 gap-3">
					<ShareRow canShare={accepted} direction="out" person={person} share={outgoing} />
					<ShareRow direction="in" person={person} share={incoming} />
					{accepted && contact ? (
						<PersonRow
							actions={
								contact.debtConnection ? (
									contact.debtConnection.status === "PENDING" &&
									contact.debtConnection.direction === "RECEIVED" ? (
										<>
											<Button
												disabled={debtAction.isPending}
												onClick={() =>
													runDebt(
														{ id: contact.debtConnection!.id, kind: "accept" },
														"Dívidas sincronizadas.",
													)
												}
												size="sm"
											>
												Aceitar
											</Button>
											<Button
												disabled={debtAction.isPending}
												onClick={() =>
													runDebt(
														{ id: contact.debtConnection!.id, kind: "decline" },
														"Convite de dívida recusado.",
													)
												}
												size="sm"
												variant="outline"
											>
												Recusar
											</Button>
										</>
									) : undefined
								) : (
									<Button
										disabled={debtAction.isPending}
										onClick={() =>
											runDebt(
												{ contactId: contact.id, kind: "invite" },
												"Convite de sincronização enviado.",
											)
										}
										size="sm"
										variant="outline"
									>
										Sincronizar dívidas
									</Button>
								)
							}
							label="Dívidas"
						>
							{contact.debtConnection?.status === "ACCEPTED" ? (
								<span>Livro de dívidas compartilhado.</span>
							) : contact.debtConnection?.status === "PENDING" ? (
								<span className="text-muted-foreground">
									{contact.debtConnection.direction === "SENT"
										? "Aguardando a pessoa aceitar a sincronização."
										: "A pessoa convidou você para sincronizar dívidas."}
								</span>
							) : (
								<span className="text-muted-foreground">Não sincronizadas</span>
							)}
						</PersonRow>
					) : null}
				</dl>
			) : null}
			{editing && contact ? (
				<EditContactDialog
					contactId={contact.id}
					name={person.name}
					onOpenChange={setEditing}
					open={editing}
				/>
			) : null}
		</li>
	);
}
