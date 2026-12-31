import { useMutation } from "@tanstack/react-query";
import { useState } from "react";
import { LuCheck, LuLink2, LuX } from "react-icons/lu";
import { Button } from "@/components/ui/Button";
import { ConfirmActionButton } from "@/components/ui/ConfirmActionButton";
import { CustomSelect } from "@/components/ui/CustomSelect";
import type { AwaitingTransfer, FinancialAccount } from "@/lib/api";
import { dataService } from "@/lib/dataService";
import { formatLocalDate } from "@/lib/date";
import { getFinancialAccountOptionLabel } from "@/lib/financial-account";
import { createCurrencyFormatter } from "@/lib/format-currency";
import { toast } from "@/lib/toast";

/** One transfer waiting for an account: choose it, point at the entry that already records it, or ignore it. */
export function ContactTransferCard({
	accounts,
	accountsError,
	accountsLoading,
	item,
	onRetryAccounts,
}: {
	accounts: FinancialAccount[];
	accountsError: boolean;
	accountsLoading: boolean;
	item: AwaitingTransfer;
	onRetryAccounts: () => void;
}) {
	const [accountId, setAccountId] = useState("");
	const resolve = useMutation({
		meta: { awaitRefetch: true, cacheOperations: ["transaction"] },
		mutationFn: (target: { financialAccountId: string } | { transactionId: string } | null) =>
			target
				? dataService.transactions.resolveContactTransfer(item.id, target)
				: dataService.transactions.delete(item.id),
		onError: error => toast.error(error.message),
		onSuccess: (_, target) =>
			toast.success(target ? "Transferência associada." : "Transferência ignorada."),
	});
	const received = item.side === "DESTINATION";
	const person = item.personName || "Outra pessoa";
	return (
		<li className="grid min-w-0 gap-3 rounded-2xl border p-4">
			<div className="flex min-w-0 items-start justify-between gap-3">
				<div className="min-w-0">
					<p className="font-semibold [overflow-wrap:anywhere]">
						{received ? `${person} enviou para você` : `Você enviou para ${person}`}
					</p>
					<p className="text-muted-foreground text-sm [overflow-wrap:anywhere]">
						{[formatLocalDate(item.date), item.time, item.description]
							.filter(Boolean)
							.join(" · ")}
					</p>
				</div>
				<strong
					className={`shrink-0 tabular-nums ${received ? "text-emerald-400" : "text-rose-400"}`}
				>
					{createCurrencyFormatter(item.currency).format(Number(item.amount))}
				</strong>
			</div>
			{item.candidates.length ? (
				<div className="grid gap-2">
					<p className="text-muted-foreground text-xs">Já está nos seus lançamentos?</p>
					{item.candidates.map(candidate => (
						<Button
							className="h-auto min-w-0 justify-start py-2 text-left whitespace-normal"
							disabled={resolve.isPending}
							key={candidate.id}
							onClick={() => resolve.mutate({ transactionId: candidate.id })}
							variant="outline"
						>
							<LuLink2 aria-hidden="true" className="shrink-0" />
							<span className="min-w-0 [overflow-wrap:anywhere]">
								{[
									candidate.description || (received ? "Entrada" : "Saída"),
									candidate.accountName,
									formatLocalDate(candidate.date),
								]
									.filter(Boolean)
									.join(" · ")}
							</span>
						</Button>
					))}
				</div>
			) : null}
			<CustomSelect
				autoSelectSingle={false}
				disabled={resolve.isPending}
				error={accountsError ? "Não foi possível carregar suas contas." : undefined}
				isLoading={accountsLoading}
				label={received ? "Conta que recebeu" : "Conta de onde saiu"}
				onRetry={onRetryAccounts}
				onValueChange={setAccountId}
				options={accounts.map(account => ({
					label: getFinancialAccountOptionLabel(account),
					value: account.id,
				}))}
				placeholder="Selecione a conta"
				required
				searchable
				value={accountId}
			/>
			<div className="flex flex-wrap justify-end gap-2">
				<ConfirmActionButton
					confirmation="Remover das suas transações? A outra pessoa mantém a dela."
					disabled={resolve.isPending}
					onConfirm={() => resolve.mutate(null)}
					variant="outline"
				>
					<LuX aria-hidden="true" /> Ignorar
				</ConfirmActionButton>
				<Button
					disabled={!accountId || resolve.isPending}
					onClick={() => resolve.mutate({ financialAccountId: accountId })}
				>
					<LuCheck aria-hidden="true" /> Associar
				</Button>
			</div>
		</li>
	);
}
