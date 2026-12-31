import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { LuPlus } from "react-icons/lu";
import { Button } from "@/components/ui/Button";
import { Skeleton } from "@/components/ui/Skeleton";
import { useCacheIdentity } from "@/lib/query-cache";
import { yieldProfileSummary } from "./yield-profile-summary";
import { yieldProfileProposalsQuery } from "./yield-profiles";
import { YieldProfileSuggestionDialog } from "./YieldProfileSuggestionDialog";

const statusLabels: Record<string, string> = {
	APPROVED: "Aprovada",
	PENDING: "Aguardando revisão",
	REJECTED: "Rejeitada",
};

/** The user's suggestions for the global catalog, with their review state. */
export function AccountProfileSuggestions({ institution }: { institution?: { id: string; name: string } }) {
	const identity = useCacheIdentity();
	const [suggesting, setSuggesting] = useState(false);
	const proposals = useQuery(yieldProfileProposalsQuery(identity!));
	return (
		<section className="space-y-3">
			<div className="flex items-center justify-between gap-3">
				<h3 className="font-medium">Perfis de conta</h3>
				<Button onClick={() => setSuggesting(true)} size="sm" type="button" variant="outline">
					<LuPlus /> Sugerir perfil
				</Button>
			</div>
			{proposals.isPending ? (
				<Skeleton className="h-14 w-full" />
			) : proposals.isError ? (
				<p role="alert">{proposals.error.message}</p>
			) : proposals.data.length ? (
				proposals.data.map(proposal => (
					<div className="rounded-xl border p-4" key={proposal.id}>
						<p className="font-medium">
							{proposal.payload.name}{" "}
							<span className="text-muted-foreground text-sm font-normal">
								- {statusLabels[proposal.status] ?? proposal.status}
							</span>
						</p>
						<p className="text-muted-foreground text-sm">
							{yieldProfileSummary(proposal.payload)}
						</p>
						{proposal.reason && <p className="text-sm">Motivo: {proposal.reason}</p>}
					</div>
				))
			) : (
				<p className="text-muted-foreground text-sm">
					Sugira um perfil para um rendimento que vale só em alguns períodos, como 121% do CDI
					enquanto a meta do mês estiver cumprida. Um administrador revisa antes de ele ficar
					disponível.
				</p>
			)}
			{suggesting && (
				<YieldProfileSuggestionDialog
					institution={institution}
					onClose={() => setSuggesting(false)}
					onSubmitted={() => void proposals.refetch()}
				/>
			)}
		</section>
	);
}
