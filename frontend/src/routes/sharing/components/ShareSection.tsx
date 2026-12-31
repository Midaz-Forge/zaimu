import { useState } from "react";
import { LuPencil } from "react-icons/lu";
import { AppBadge } from "@/components/ui/AppBadge";
import { Button } from "@/components/ui/Button";
import { ConfirmActionButton } from "@/components/ui/ConfirmActionButton";
import { useDataShareAction } from "@/hooks/use-data-shares";
import type { DataShare, DataShareRule } from "@/lib/api/data-shares";
import { toast } from "@/lib/toast";
import { label, permissionLabels, resourceTypeLabels, scopeLabels, statusLabels } from "./share-labels";
import { ShareColorPicker } from "./ShareColorPicker";
import { ShareDialog } from "./ShareDialog";

const ruleTarget = (rule: DataShareRule) =>
	rule.scope === "ALL"
		? "Tudo"
		: rule.scope === "RESOURCE_TYPE" && rule.resourceType
			? label(resourceTypeLabels, rule.resourceType)
			: (rule.label ?? label(scopeLabels, rule.scope));

/** What one person shares with the other, seen from the sender (`direction="out"`) or the recipient (`"in"`). */
export function ShareSection({ direction, share }: { direction: "in" | "out"; share: DataShare }) {
	const action = useDataShareAction();
	const [editing, setEditing] = useState(false);
	const person = direction === "out" ? share.recipientName : share.ownerName;
	const run = (kind: "accept" | "decline" | "revoke", success: string) =>
		action.mutate(
			{ id: share.id, kind },
			{
				onError: error =>
					toast.error(error instanceof Error ? error.message : "Não foi possível concluir a ação."),
				onSuccess: () => toast.success(success),
			},
		);
	return (
		<section
			aria-label={direction === "out" ? `Compartilhado com ${person}` : `Compartilhado por ${person}`}
			className="bg-muted/30 grid min-w-0 gap-3 rounded-xl border p-3"
		>
			<div className="flex flex-wrap items-center justify-between gap-2">
				<p className="text-sm font-semibold">
					{direction === "out" ? "Você compartilha" : "Compartilha com você"}
				</p>
				<AppBadge variant={share.status === "ACCEPTED" ? "default" : "outline"}>
					{label(statusLabels, share.status)}
				</AppBadge>
			</div>
			<ul aria-label="Regras do compartilhamento" className="grid gap-1 text-sm">
				{share.rules.map(rule => (
					<li className="flex flex-wrap items-center gap-2" key={rule.id}>
						<span>{ruleTarget(rule)}</span>
						<span className="text-muted-foreground text-xs">
							{rule.scope === "ALL" ? "" : `(${label(scopeLabels, rule.scope)}) · `}
							{label(permissionLabels, rule.permission)}
						</span>
					</li>
				))}
			</ul>
			{direction === "in" && share.status === "ACCEPTED" && <ShareColorPicker share={share} />}
			<div className="flex flex-wrap gap-2">
				{direction === "in" && share.status === "PENDING" && (
					<>
						<Button
							disabled={action.isPending}
							onClick={() =>
								run(
									"accept",
									`Agora você vê os dados compartilhados por ${share.ownerName}.`,
								)
							}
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
				)}
				{direction === "out" && (
					<Button onClick={() => setEditing(true)} size="sm" variant="outline">
						<LuPencil /> Editar regras
					</Button>
				)}
				{(direction === "out" || share.status === "ACCEPTED") && (
					<ConfirmActionButton
						confirmation={
							direction === "out"
								? `${person} perderá o acesso. Confirmar?`
								: "Você deixará de ver esses dados. Confirmar?"
						}
						disabled={action.isPending}
						onConfirm={() =>
							run(
								"revoke",
								direction === "out"
									? "Compartilhamento encerrado."
									: "Você deixou de receber estes dados.",
							)
						}
						size="sm"
						variant="outline"
					>
						{direction === "out" ? "Encerrar compartilhamento" : "Deixar de receber"}
					</ConfirmActionButton>
				)}
			</div>
			{direction === "out" && (
				<ShareDialog onOpenChange={setEditing} open={editing} share={share} />
			)}
		</section>
	);
}
