import { useState } from "react";
import { LuPencil, LuShare2 } from "react-icons/lu";
import { Button } from "@/components/ui/Button";
import { ConfirmActionButton } from "@/components/ui/ConfirmActionButton";
import { useDataShareAction } from "@/hooks/use-data-shares";
import type { DataShare, DataShareRule } from "@/lib/api/data-shares";
import { toast } from "@/lib/toast";
import { PersonRow } from "./PersonRow";
import { label, permissionLabels, resourceTypeLabels, scopeLabels } from "./share-labels";
import { ShareColorPicker } from "./ShareColorPicker";
import { ShareDialog } from "./ShareDialog";

const ruleTarget = (rule: DataShareRule) =>
	rule.scope === "ALL"
		? "Tudo"
		: rule.scope === "RESOURCE_TYPE" && rule.resourceType
			? label(resourceTypeLabels, rule.resourceType)
			: (rule.label ?? label(scopeLabels, rule.scope));

/** What one person shares with the other: the user's side (`direction="out"`) or the other person's (`"in"`). */
export function ShareRow({
	canShare = false,
	direction,
	person,
	share,
}: {
	/** Offers to start sharing while nothing is shared. */
	canShare?: boolean;
	direction: "in" | "out";
	person: { email: string; name: string };
	share?: DataShare;
}) {
	const action = useDataShareAction();
	const [dialogOpen, setDialogOpen] = useState(false);
	const out = direction === "out";
	const pending = share?.status === "PENDING";
	const run = (kind: "accept" | "decline" | "revoke", success: string) =>
		share &&
		action.mutate(
			{ id: share.id, kind },
			{
				onError: error =>
					toast.error(error instanceof Error ? error.message : "Não foi possível concluir a ação."),
				onSuccess: () => toast.success(success),
			},
		);
	const answer = (
		<>
			<Button
				disabled={action.isPending}
				onClick={() => run("accept", `Agora você vê os dados compartilhados por ${person.name}.`)}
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
	);
	const end = (
		<ConfirmActionButton
			confirmation={
				out
					? `${person.name} perderá o acesso. Confirmar?`
					: "Você deixará de ver esses dados. Confirmar?"
			}
			disabled={action.isPending}
			onConfirm={() =>
				run("revoke", out ? "Compartilhamento encerrado." : "Você deixou de receber estes dados.")
			}
			size="sm"
			variant="outline"
		>
			{out ? "Parar" : "Deixar de receber"}
		</ConfirmActionButton>
	);
	const edit =
		share || canShare ? (
			<Button onClick={() => setDialogOpen(true)} size="sm" variant="outline">
				{share ? <LuPencil /> : <LuShare2 />} {share ? "Editar" : "Compartilhar"}
			</Button>
		) : null;
	return (
		<PersonRow
			actions={
				out ? (
					<>
						{edit}
						{share ? end : null}
					</>
				) : share ? (
					pending ? (
						answer
					) : (
						end
					)
				) : undefined
			}
			label={out ? "Você compartilha" : "Compartilha com você"}
		>
			{share ? (
				<ul
					aria-label={out ? `Compartilhado com ${person.name}` : `Compartilhado por ${person.name}`}
					className="grid gap-1"
				>
					{share.rules.map(rule => (
						<li key={rule.id}>
							{ruleTarget(rule)}{" "}
							<span className="text-muted-foreground">
								{rule.scope === "ALL" || rule.scope === "RESOURCE_TYPE"
									? ""
									: `(${label(scopeLabels, rule.scope)}) `}
								· {label(permissionLabels, rule.permission)}
							</span>
						</li>
					))}
				</ul>
			) : (
				<span className="text-muted-foreground">Nada</span>
			)}
			{pending ? (
				<span className="text-xs text-amber-400">
					{out ? "Aguardando a pessoa aceitar" : "Aguardando sua resposta"}
				</span>
			) : null}
			{!out && share?.status === "ACCEPTED" ? <ShareColorPicker share={share} /> : null}
			{out && dialogOpen ? (
				<ShareDialog
					onOpenChange={setDialogOpen}
					open={dialogOpen}
					person={share ? undefined : person}
					share={share}
				/>
			) : null}
		</PersonRow>
	);
}
