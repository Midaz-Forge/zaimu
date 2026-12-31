import { useMutation } from "@tanstack/react-query";
import { LuCheck, LuX } from "react-icons/lu";
import { ActionGroup } from "@/components/ui/ActionGroup";
import { Button } from "@/components/ui/Button";
import { FormField } from "@/components/ui/FormField";
import { useDebouncedInput } from "@/hooks/use-debounced-input";
import { type GetStoresReviewProposalsResponse, postStoresReviewProposalsById } from "@/lib/api";
import { showToast } from "@/stores";
import { patternPositionClause } from "../../../../../../shared/pattern-position";

export function StoreProposalRow({ proposal }: { proposal: GetStoresReviewProposalsResponse[number] }) {
	const [reason, setReason] = useDebouncedInput("", () => undefined);
	const stale = proposal.baseVersion !== proposal.version;
	const review = useMutation({
		meta: { cacheOperations: ["store", "storeReview"] },
		mutationFn: (action: "APPROVE" | "REJECT") =>
			postStoresReviewProposalsById({
				// The current name is on screen, so approving is a decision on this very version.
				body: { action, confirmedVersion: proposal.version, reason: reason.trim() || undefined },
				path: { id: proposal.id },
			}),
		onError: error => showToast(error.message, "negative"),
		onSuccess: () => showToast("Revisão registrada", "positive"),
	});
	return (
		<article className="grid min-w-0 gap-3 rounded-xl border p-4">
			<div className="grid gap-1">
				<h3 className="font-semibold break-words">
					{proposal.kind === "MERGE"
						? `Juntar ${proposal.name} a ${proposal.targetName ?? "outra loja"}`
						: proposal.kind === "TAGS"
							? `Tags de ${proposal.name}: ${proposal.payload.tags?.join(", ") || "nenhuma"}`
							: proposal.kind === "PATTERN"
								? `Compras cuja descrição ${patternPositionClause(proposal.payload.position ?? "STARTS", proposal.payload.pattern ?? "")} são ${proposal.name}`
								: `Mudar ${proposal.name} para ${proposal.payload.name ?? ""}`}
				</h3>
				{proposal.kind === "TAGS" && (
					<p className="text-muted-foreground text-sm break-words">
						Hoje: {proposal.currentTags.join(", ") || "nenhuma"}
					</p>
				)}
				<p className="text-muted-foreground text-sm break-words">
					Sugerido por {proposal.authorName ?? "usuário removido"}
				</p>
				{stale && (
					<p className="text-sm break-words">
						A loja mudou depois da sugestão: na época se chamava {proposal.payload.previousName}.
					</p>
				)}
			</div>
			<FormField
				id={`reason-${proposal.id}`}
				label="Motivo (obrigatório para rejeitar)"
				name="review-reason"
				onChange={event => setReason(event.currentTarget.value)}
				placeholder="Ex: São lojas diferentes"
				type="text"
				value={reason}
			/>
			<ActionGroup>
				<Button
					disabled={review.isPending || !reason.trim()}
					onClick={() => review.mutate("REJECT")}
					variant="outline"
				>
					<LuX />
					Rejeitar
				</Button>
				<Button disabled={review.isPending} onClick={() => review.mutate("APPROVE")}>
					<LuCheck />
					Aprovar
				</Button>
			</ActionGroup>
		</article>
	);
}
