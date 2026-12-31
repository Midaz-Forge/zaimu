import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { LuCheck, LuX } from "react-icons/lu";
import { ActionGroup } from "@/components/ui/ActionGroup";
import { Button } from "@/components/ui/Button";
import { FormField } from "@/components/ui/FormField";
import {
	postFinancialAccountsYieldProfileProposalsReviewById,
	type PostFinancialAccountsYieldProfileProposalsReviewByIdBody,
} from "@/lib/api";
import { yieldProfileSummary } from "@/routes/accounts/components/yield-profile-summary";
import { showToast, useAuthStore } from "@/stores";
import { StaleProposalNotice } from "../../components";
import type { YieldProfileProposal } from "./YieldProfileProposalReview";

const kindLabels: Record<string, string> = {
	CREATE: "Novo perfil",
	UPDATE: "Alteração de perfil",
};

export function YieldProfileProposalRow({ proposal }: { proposal: YieldProfileProposal }) {
	const client = useQueryClient();
	const userId = useAuthStore(state => state.user?.id);
	const [reason, setReason] = useState("");
	const [confirmedVersion, setConfirmedVersion] = useState<number>();
	const [pending, setPending] = useState(false);
	const stale =
		proposal.current !== null &&
		proposal.baseVersion !== null &&
		proposal.baseVersion !== proposal.current.version;
	const unconfirmed = stale && confirmedVersion !== proposal.current?.version;
	const review = (action: PostFinancialAccountsYieldProfileProposalsReviewByIdBody["action"]) => {
		setPending(true);
		void postFinancialAccountsYieldProfileProposalsReviewById({
			body: {
				action,
				confirmedVersion: unconfirmed ? undefined : confirmedVersion,
				reason: reason.trim() || undefined,
			},
			path: { id: proposal.id },
		})
			.then(() => {
				showToast("Revisão registrada", "positive");
				void client.invalidateQueries({ queryKey: ["admin-yield-profile-proposals", userId] });
				void client.invalidateQueries({ queryKey: ["admin-yield-profiles", userId] });
			})
			.catch(error => showToast(error.message, "negative"))
			.finally(() => setPending(false));
	};
	return (
		<article className="grid min-w-0 gap-3 rounded-xl border p-4">
			<h3 className="font-semibold">
				{kindLabels[proposal.kind] ?? proposal.kind} - {proposal.payload.name}
			</h3>
			<p className="text-muted-foreground text-sm">
				Autor: {proposal.authorName ?? proposal.authorId}
				{proposal.payload.institutionId ? " - Restrito a uma instituição" : " - Qualquer instituição"}
			</p>
			<p className="text-sm">
				Proposto: {yieldProfileSummary(proposal.payload)}
				{proposal.current && (
					<>
						<br />
						Atual: {proposal.current.name} - {yieldProfileSummary(proposal.current)}
					</>
				)}
			</p>
			{unconfirmed && proposal.current && (
				<StaleProposalNotice
					onConfirm={() => setConfirmedVersion(proposal.current!.version)}
					version={proposal.current.version}
				>
					<p>O perfil mudou depois desta sugestão. Confira os valores atuais antes de aprovar.</p>
				</StaleProposalNotice>
			)}
			<FormField
				id={`yield-profile-reason-${proposal.id}`}
				label="Motivo da revisão"
				name="yield-profile-review-reason"
				onChange={event => setReason(event.currentTarget.value)}
				placeholder="Ex: Taxa incorreta"
				type="text"
				value={reason}
			/>
			<ActionGroup>
				<Button
					disabled={pending || unconfirmed}
					onClick={() => review("APPROVE")}
					size="sm"
					type="button"
				>
					<LuCheck /> Aprovar
				</Button>
				<Button
					disabled={pending || !reason.trim()}
					onClick={() => review("REJECT")}
					size="sm"
					type="button"
					variant="outline"
				>
					<LuX /> Rejeitar
				</Button>
			</ActionGroup>
		</article>
	);
}
