import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { LuCheck, LuX } from "react-icons/lu";
import { ActionGroup } from "@/components/ui/ActionGroup";
import { Button } from "@/components/ui/Button";
import { FormField } from "@/components/ui/FormField";
import { useDebouncedInput } from "@/hooks/use-debounced-input";
import { postCryptoAssetsReviewProposalsById } from "@/lib/api";
import { formatLocalDate } from "@/lib/date";
import { showToast } from "@/stores";
import { useCurrencyStore } from "@/stores/currency";
import type { CryptoAssetReviewProposal } from "./types";

const statusLabels: Record<string, string> = {
	APPROVED: "Aprovada",
	PENDING: "Pendente",
	REJECTED: "Rejeitada",
};

function quoteLabel(proposal: CryptoAssetReviewProposal) {
	if (proposal.baseAssetCode)
		return `Referência de preço a ${proposal.baseAssetCode}${
			proposal.baseAssetUnits && proposal.baseAssetUnits !== "1"
				? ` (1 ${proposal.baseAssetCode} = ${proposal.baseAssetUnits} ${proposal.assetCode})`
				: ""
		}`;
	if (proposal.pegCurrency) return `Paridade com ${proposal.pegCurrency}`;
	return "Cotação manual";
}

export function CryptoAssetProposalRow({ proposal }: { proposal: CryptoAssetReviewProposal }) {
	const queryClient = useQueryClient();
	const [reason, setReason] = useDebouncedInput("", () => undefined);
	const [pending, setPending] = useState(false);
	const review = (action: "APPROVE" | "REJECT") => {
		setPending(true);
		void postCryptoAssetsReviewProposalsById({
			body: { action, reason: reason.trim() || undefined },
			path: { id: proposal.id },
		})
			.then(async () => {
				showToast("Revisão registrada", "positive");
				await Promise.all([
					queryClient.invalidateQueries({ queryKey: ["crypto-assets-review"] }),
					queryClient.invalidateQueries({ queryKey: ["admin-crypto-assets"] }),
					useCurrencyStore.getState().refreshCryptoAssets(),
				]);
			})
			.catch(error => showToast(error.message, "negative"))
			.finally(() => setPending(false));
	};
	return (
		<article className="grid min-w-0 gap-3 rounded-xl border p-4">
			<h3 className="font-semibold break-words">
				{proposal.assetCode} - {proposal.name}
			</h3>
			<p className="text-muted-foreground text-sm break-words">
				{statusLabels[proposal.status] ?? proposal.status} - Autor: {proposal.authorName} -{" "}
				{quoteLabel(proposal)} · {proposal.decimals}{" "}
				{proposal.decimals === 1 ? "casa decimal" : "casas decimais"} -{" "}
				{formatLocalDate(proposal.createdAt.toString())}
			</p>
			{proposal.reason && <p className="text-sm">Resultado: {proposal.reason}</p>}
			{proposal.status === "PENDING" && (
				<>
					<FormField
						id={`reason-${proposal.id}`}
						label="Motivo da revisão"
						name="review-reason"
						onChange={event => setReason(event.currentTarget.value)}
						placeholder="Ex: Símbolo de token dúbio"
						type="text"
						value={reason}
					/>
					<ActionGroup>
						<Button
							disabled={pending || !reason.trim()}
							onClick={() => review("REJECT")}
							variant="outline"
						>
							<LuX />
							Rejeitar
						</Button>
						<Button disabled={pending} onClick={() => review("APPROVE")}>
							<LuCheck />
							Aprovar
						</Button>
					</ActionGroup>
				</>
			)}
		</article>
	);
}
