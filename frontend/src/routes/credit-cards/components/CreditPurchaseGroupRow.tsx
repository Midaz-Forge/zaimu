import { type ReactNode, useId, useState } from "react";
import { LuChevronDown, LuChevronUp } from "react-icons/lu";
import { TransactionBadges } from "@/components/transactions/TransactionListItem/TransactionBadges";
import { Button } from "@/components/ui/Button";
import type { CreditPurchase } from "@/lib/api";
import { formatLocalDate } from "@/lib/date";
import { formatDebtSplitBadge } from "@/lib/debt-split";
import { createCurrencyFormatter } from "@/lib/format-currency";
import { formatInstallmentRanges } from "./credit-card-statement-purchases";

/**
 * Several installments of one purchase in the same statement (anticipated installments): one compact
 * collapsed line with the range and the total; expanding lists each installment with its own actions.
 */
export function CreditPurchaseGroupRow({
	children,
	purchases,
}: {
	/** One compact `CreditPurchaseRow` per installment, in statement order. */
	children: ReactNode;
	purchases: CreditPurchase[];
}) {
	const [expanded, setExpanded] = useState(false);
	const contentId = useId();
	const first = purchases[0]!;
	const currency = createCurrencyFormatter(first.bookingCurrency ?? "BRL");
	const total = purchases.reduce((sum, purchase) => sum + purchase.installmentAmount, 0);
	const name =
		(first.description ?? "").replace(/^Parcelamento\s*-\s*/u, "").trim() || first.storeName || "Compra";
	const debtPersonName = formatDebtSplitBadge(first.debtSplit);
	const ranges = formatInstallmentRanges(purchases.map(purchase => purchase.currentInstallment));

	return (
		<div className="bg-card min-w-0 rounded-xl border">
			<div className="flex min-w-0 items-start gap-3 p-3">
				<div className="min-w-0 flex-1">
					<p className="font-medium sm:truncate">{name}</p>
					<p className="text-muted-foreground text-xs">
						{formatLocalDate(first.purchaseDate)} · Parcelas {ranges}/{first.installments} ·{" "}
						{purchases.length} nesta fatura
					</p>
					{first.storeName || debtPersonName || first.tags?.length ? (
						<div className="mt-2">
							<TransactionBadges
								accounts={[]}
								debtPersonName={debtPersonName}
								isRecurring={Boolean(first.recurrenceId)}
								storeName={first.storeName}
								tags={first.tags}
							/>
						</div>
					) : null}
				</div>
				<strong className="shrink-0 tabular-nums">{currency.format(total)}</strong>
				<Button
					aria-controls={contentId}
					aria-expanded={expanded}
					aria-label={expanded ? "Minimizar" : "Expandir"}
					className="shrink-0 cursor-pointer"
					onClick={() => setExpanded(value => !value)}
					size="icon-sm"
					type="button"
					variant="outline"
				>
					{expanded ? <LuChevronUp /> : <LuChevronDown />}
				</Button>
			</div>
			<div className="grid gap-2 border-t p-2" hidden={!expanded} id={contentId}>
				{children}
			</div>
		</div>
	);
}
