import { useState } from "react";
import { LuCalendarClock, LuCheck, LuX } from "react-icons/lu";
import { AlignedGrid, AlignedGridItem, AlignedSlot } from "@/components/ui/AlignedGrid";
import { Button } from "@/components/ui/Button";
import { Chip } from "@/components/ui/Chip";
import { CollapsibleListingSection } from "@/components/ui/CollapsibleListingSection";
import { ConfirmActionButton } from "@/components/ui/ConfirmActionButton";
import { formatLocalDate, getLocalDateKey } from "@/lib/date";
import { showToast } from "@/stores";
import { CashbackAmount } from "./CashbackAmount";
import { CashbackReceiptDialog } from "./CashbackReceiptDialog";
import { type CashbackReward, useCancelCashback, useCashback } from "./use-cashback";

const sourceLabel = (reward: CashbackReward) => reward.storeName || reward.purchaseDescription || "Compra";

/** Future cashback entries: drafts that enter the balance only when the user or a synced deposit confirms them. */
export function CashbackDrafts() {
	const drafts = useCashback();
	const cancel = useCancelCashback();
	const [editing, setEditing] = useState<{ mode: "confirm" | "postpone"; reward: CashbackReward } | null>(
		null,
	);
	if (!drafts.data?.length) return null;
	const today = getLocalDateKey();
	const due = drafts.data.filter(reward => reward.estimatedDate && reward.estimatedDate <= today).length;
	const count = drafts.data.length;
	return (
		<>
			<CollapsibleListingSection
				summary={[
					`${count} ${count === 1 ? "rascunho" : "rascunhos"}`,
					due ? `${due} já ${due === 1 ? "deveria" : "deveriam"} ter caído` : null,
				]
					.filter(Boolean)
					.join(" · ")}
				title="Cashback a receber"
			>
				<AlignedGrid className="lg:grid-cols-2">
					{drafts.data.map(reward => {
						const late = Boolean(reward.estimatedDate && reward.estimatedDate <= today);
						return (
							<AlignedGridItem
								className="rounded-2xl border border-dashed border-white/15 p-4"
								key={reward.id}
								slots={3}
							>
								<AlignedSlot className="flex items-start justify-between gap-3" gap={false}>
									<span className="min-w-0">
										<span className="block truncate font-semibold">{reward.name}</span>
										<span className="text-muted-foreground block truncate text-sm">
											{sourceLabel(reward)} · {formatLocalDate(reward.purchaseDate)}
										</span>
									</span>
									<CashbackAmount reward={reward} />
								</AlignedSlot>
								<AlignedSlot className="flex flex-wrap gap-1.5">
									<Chip tone="muted">Rascunho</Chip>
									{reward.estimatedDate && (
										<Chip tone={late ? "warning" : "neutral"}>
											<LuCalendarClock aria-hidden="true" />
											{late ? "Previsto para" : "Cai por volta de"}{" "}
											{formatLocalDate(reward.estimatedDate)}
										</Chip>
									)}
									{reward.expectedAmount === null && (
										<Chip tone="warning">Sem cotação</Chip>
									)}
								</AlignedSlot>
								<AlignedSlot className="flex flex-wrap justify-end gap-2">
									<ConfirmActionButton
										confirmation="O programa não vai pagar?"
										disabled={cancel.isPending && cancel.variables === reward.id}
										onConfirm={() =>
											cancel.mutate(reward.id, {
												onError: error => showToast(error.message, "negative"),
												onSuccess: () => showToast("Cashback cancelado.", "info"),
											})
										}
										size="sm"
										type="button"
										variant="outline"
									>
										<LuX /> Não caiu
									</ConfirmActionButton>
									<Button
										onClick={() => setEditing({ mode: "postpone", reward })}
										size="sm"
										variant="outline"
									>
										<LuCalendarClock /> Adiar
									</Button>
									<Button onClick={() => setEditing({ mode: "confirm", reward })} size="sm">
										<LuCheck /> Caiu
									</Button>
								</AlignedSlot>
							</AlignedGridItem>
						);
					})}
				</AlignedGrid>
			</CollapsibleListingSection>
			{editing && (
				<CashbackReceiptDialog
					key={editing.reward.id}
					mode={editing.mode}
					onClose={() => setEditing(null)}
					reward={editing.reward}
				/>
			)}
		</>
	);
}
