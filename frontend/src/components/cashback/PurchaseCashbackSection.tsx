import { useState } from "react";
import { LuCheck, LuPlus, LuRotateCcw } from "react-icons/lu";
import { Button } from "@/components/ui/Button";
import { Chip } from "@/components/ui/Chip";
import { FormSection } from "@/components/ui/FormSection";
import { Skeleton } from "@/components/ui/Skeleton";
import { formatLocalDate } from "@/lib/date";
import { showToast } from "@/stores";
import { CashbackAmount } from "./CashbackAmount";
import { CashbackProgramFields } from "./CashbackProgramFields";
import { CashbackReceiptDialog } from "./CashbackReceiptDialog";
import { emptyProgram, programBody, programProblem } from "./program-input";
import {
	type CashbackReward,
	type CashbackSource,
	useAddCashback,
	useCashback,
	useCashbackAvailable,
	useReopenCashback,
} from "./use-cashback";

const statusChips = {
	CANCELLED: { label: "Cancelado", tone: "danger" },
	CONFIRMED: { label: "Confirmado", tone: "positive" },
	PENDING: { label: "Rascunho", tone: "muted" },
} as const satisfies Record<CashbackReward["status"], { label: string; tone: string }>;

/** Cashback a saved purchase earned, with programs added after it was registered or imported. Saves at once. */
export function PurchaseCashbackSection({ currency, source }: { currency: string; source: CashbackSource }) {
	const available = useCashbackAvailable();
	const rewards = useCashback(source);
	const add = useAddCashback();
	const reopen = useReopenCashback();
	const [draft, setDraft] = useState<typeof emptyProgram | null>(null);
	const [error, setError] = useState<string | null>(null);
	const [confirming, setConfirming] = useState<CashbackReward | null>(null);
	if (!available) return null;
	const count = rewards.data?.length ?? 0;
	const save = () => {
		if (!draft) return;
		const problem = programProblem(draft);
		setError(problem);
		if (problem) return;
		add.mutate(
			{ program: programBody(draft), source },
			{
				onError: failure => setError(failure.message),
				onSuccess: () => {
					setDraft(null);
					showToast("Cashback adicionado à compra.", "positive");
				},
			},
		);
	};
	return (
		<FormSection
			summary={
				rewards.isPending
					? "Carregando"
					: rewards.isError
						? "Não foi possível carregar"
						: count
							? `${count} ${count === 1 ? "cashback" : "cashbacks"} além do cartão`
							: "Nenhum além do cartão"
			}
			title="Cashback"
		>
			{rewards.isPending ? (
				<Skeleton className="h-14" />
			) : rewards.isError ? (
				<Button onClick={() => void rewards.refetch()} type="button" variant="outline">
					Tentar novamente
				</Button>
			) : (
				rewards.data.map(reward => (
					<div
						className="flex flex-wrap items-center justify-between gap-2 rounded-xl border p-3 text-sm"
						key={reward.id}
					>
						<span className="min-w-0">
							<span className="block truncate font-semibold">{reward.name}</span>
							<CashbackAmount reward={reward} />
							{reward.status === "PENDING" && reward.estimatedDate && (
								<span className="text-muted-foreground">
									{" "}
									· por volta de {formatLocalDate(reward.estimatedDate)}
								</span>
							)}
						</span>
						<span className="ml-auto flex items-center gap-2">
							<Chip tone={statusChips[reward.status].tone}>
								{statusChips[reward.status].label}
							</Chip>
							{reward.status === "PENDING" ? (
								<Button
									onClick={() => setConfirming(reward)}
									size="sm"
									type="button"
									variant="outline"
								>
									<LuCheck /> Caiu
								</Button>
							) : (
								<Button
									disabled={reopen.isPending && reopen.variables === reward.id}
									onClick={() =>
										reopen.mutate(reward.id, {
											onError: failure => showToast(failure.message, "negative"),
											onSuccess: () => showToast("Cashback voltou a rascunho.", "info"),
										})
									}
									size="sm"
									type="button"
									variant="outline"
								>
									<LuRotateCcw /> Desfazer
								</Button>
							)}
						</span>
					</div>
				))
			)}
			{draft ? (
				<div className="grid gap-3 rounded-xl border p-3">
					<CashbackProgramFields
						currency={currency}
						error={error}
						onChange={setDraft}
						value={draft}
					/>
					<div className="flex justify-end gap-2">
						<Button onClick={() => setDraft(null)} size="sm" type="button" variant="outline">
							Descartar
						</Button>
						<Button disabled={add.isPending} onClick={save} size="sm" type="button">
							<LuCheck /> Adicionar
						</Button>
					</div>
				</div>
			) : (
				<Button
					className="justify-self-end"
					onClick={() => {
						setError(null);
						setDraft(emptyProgram);
					}}
					size="sm"
					type="button"
					variant="outline"
				>
					<LuPlus /> Adicionar programa
				</Button>
			)}
			{confirming && (
				<CashbackReceiptDialog
					mode="confirm"
					onClose={() => setConfirming(null)}
					reward={confirming}
				/>
			)}
		</FormSection>
	);
}
