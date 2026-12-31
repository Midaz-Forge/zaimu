import { useMutation, useQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import { LuCheck, LuPencil } from "react-icons/lu";
import { TagPicker } from "@/components/tags";
import { Button } from "@/components/ui/Button";
import { CustomSelect } from "@/components/ui/CustomSelect";
import { Dialog, DialogBody } from "@/components/ui/Dialog";
import {
	glassDialogBody,
	GlassDialogContent,
	GlassDialogFooter,
	GlassDialogHeader,
} from "@/components/ui/GlassDialog";
import { CatSpinner } from "@/components/ui/ZaimuLoader";
import type { Transaction } from "@/lib/api";
import { dataService } from "@/lib/dataService";
import { formatLocalDate, formatLocalTime } from "@/lib/date";
import { getFinancialAccountOptionLabel } from "@/lib/financial-account";
import { createCurrencyFormatter } from "@/lib/format-currency";
import { queryKeys, useCacheIdentity } from "@/lib/query-cache";
import { sortOptions } from "@/lib/sort-options";
import { toast } from "@/lib/toast";
import { getTransactionTitle } from "@/lib/transaction-title";
import { useAuthStore } from "@/stores/auth";

const allowedAccountTypes = new Set(["CHECKING", "INVESTMENT", "SAVINGS", "CASH"]);

/**
 * Another user's transaction, purchase or loan shown at the viewer's debt share. Only the viewer's tags and their
 * own reference account (origin when they owe, destination when they are owed) can change; the source stays theirs.
 */
export function EditDebtShareDialog({
	onOpenChange,
	open,
	transaction,
}: {
	onOpenChange: (open: boolean) => void;
	open: boolean;
	transaction: Transaction | null;
}) {
	const identity = useCacheIdentity();
	const currentUserId = useAuthStore(state => state.user?.id);
	const debtShare = transaction?.debtShare;
	const [accountId, setAccountId] = useState("");
	const [tags, setTags] = useState<string[]>([]);
	const accountsQuery = useQuery({
		enabled: identity !== null && open,
		queryFn: () => dataService.accounts.getAllIncludingHidden(),
		queryKey: [...queryKeys.accounts.list(identity!), "including-hidden"],
	});
	const accountOptions = useMemo(() => {
		const own = (accountsQuery.data ?? []).filter(
			account =>
				(account.ownerId ?? currentUserId) === currentUserId && allowedAccountTypes.has(account.type),
		);
		return sortOptions([
			{ label: "Sem conta", special: true, value: "" },
			...own.map(account => ({
				label: getFinancialAccountOptionLabel(account),
				value: account.id,
			})),
		]);
	}, [accountsQuery.data, currentUserId]);
	useEffect(() => {
		if (!open || !transaction) return;
		setAccountId(transaction.debtShare?.accountId ?? "");
		setTags(transaction.tags ?? []);
	}, [open, transaction]);
	const update = useMutation({
		meta: { cacheOperations: ["transaction"] },
		mutationFn: (input: { eventId: string; accountId: string; tags: string[] }) =>
			dataService.transactions.updateDebtShare(input.eventId, {
				financialAccountId: input.accountId || null,
				tags: input.tags,
			}),
		onError: error => toast.error(error.message),
		onSuccess: () => {
			toast.success("Dívida atualizada.");
			onOpenChange(false);
		},
	});
	if (!transaction || !debtShare) return null;
	const currency = transaction.bookingCurrency ?? transaction.currency ?? "BRL";
	const amountText = createCurrencyFormatter(currency).format(Number(transaction.amount));
	const sign = transaction.type === "INCOME" ? "+" : "−";
	const time = formatLocalTime(transaction.time);
	return (
		<Dialog onOpenChange={onOpenChange} open={open}>
			<GlassDialogContent>
				<GlassDialogHeader
					description="Altere somente as suas tags e a sua conta nesta dívida."
					icon={<LuPencil className="size-[18px]" />}
					title="Editar dívida"
				/>
				<DialogBody className="m-0 min-h-0 flex-1">
					<div className={glassDialogBody}>
						<div className="grid gap-3.5">
							<div className="rounded-2xl border border-white/10 bg-white/[.03] p-3.5">
								<div className="flex items-start justify-between gap-3">
									<div className="min-w-0">
										<p className="truncate font-semibold">
											{getTransactionTitle(transaction)}
										</p>
										<p className="text-muted-foreground text-xs">
											{formatLocalDate(transaction.date)}
											{time ? ` · ${time}` : ""}
											{` · Dívida com ${debtShare.ownerName}`}
										</p>
									</div>
									<strong
										className={
											transaction.type === "INCOME"
												? "whitespace-nowrap text-emerald-400 tabular-nums"
												: "whitespace-nowrap text-rose-400 tabular-nums"
										}
									>
										{sign}
										{amountText}
									</strong>
								</div>
							</div>
							<CustomSelect
								disabled={accountsQuery.isPending || accountsQuery.isError}
								label={transaction.type === "INCOME" ? "Conta de destino" : "Conta de origem"}
								onValueChange={setAccountId}
								options={accountOptions}
								placeholder="Sem conta"
								searchable
								value={accountId}
								variant="glass"
							/>
							<TagPicker
								appearance="flow"
								label="Tags"
								onValueChange={setTags}
								ownerId=""
								value={tags}
							/>
							<p className="text-muted-foreground text-xs">
								A conta fica só como referência da sua parte: não move saldo, totais nem
								relatórios.
							</p>
						</div>
					</div>
				</DialogBody>
				<GlassDialogFooter>
					<Button onClick={() => onOpenChange(false)} size="xl" type="button" variant="outline">
						Descartar
					</Button>
					<Button
						disabled={update.isPending}
						onClick={() => update.mutate({ accountId, eventId: debtShare.eventId, tags })}
						size="xl"
						type="button"
						variant="default"
					>
						{update.isPending ? (
							<CatSpinner />
						) : (
							<LuCheck aria-hidden="true" className="size-4" />
						)}
						{update.isPending ? "Salvando…" : "Salvar"}
					</Button>
				</GlassDialogFooter>
			</GlassDialogContent>
		</Dialog>
	);
}
