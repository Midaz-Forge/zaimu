import { Chip } from "@/components/ui/Chip";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/Dialog";
import { DialogBody } from "@/components/ui/DialogBody";
import type { Dashboard } from "@/lib/api";
import { formatLocalDate } from "@/lib/date";
import { createCurrencyFormatter } from "@/lib/format-currency";
import { dashboardColors } from "./dashboard-motion";
import { ShortfallDismissButton } from "./ShortfallDismissButton";

interface DashboardShortfallDialogProps {
	accountName: string;
	currencyCode: string;
	onClose: () => void;
	shortfall: NonNullable<Dashboard["accountShortfalls"]>[number];
}

const fallbackNames = { EXPENSE: "Saída prevista", INCOME: "Entrada prevista", TRANSFER: "Transferência" };

/** Lançamentos previstos até o fim do mês na conta, destacando as saídas que passam do saldo. */
export function DashboardShortfallDialog({
	accountName,
	currencyCode,
	onClose,
	shortfall,
}: DashboardShortfallDialogProps) {
	const currency = createCurrencyFormatter(currencyCode);
	return (
		<Dialog onOpenChange={open => !open && onClose()} open>
			<DialogContent width={520}>
				<DialogHeader>
					<DialogTitle>Lançamentos previstos - {accountName}</DialogTitle>
					<DialogDescription>
						Saldo atual de {currency.format(shortfall.openingBalance)}. As saídas destacadas
						excedem o saldo.
					</DialogDescription>
				</DialogHeader>
				<DialogBody>
					<ul className="m-0 flex list-none flex-col gap-2 p-0">
						{shortfall.movements.map((movement, index) => {
							const exceeds = movement.amount < 0 && movement.balance < 0;
							return (
								<li
									className={`flex flex-wrap items-center justify-between gap-3 rounded-xl border px-3.5 py-2.5 ${exceeds ? "border-[#ff4d6d]/40 bg-[#ff4d6d]/10" : "border-white/10"}`}
									// Read-only snapshot without ids for projected rows: the position is the identity.
									key={`${movement.date}-${index}`}
								>
									<div className="min-w-0 flex-1">
										<p
											className="m-0 truncate text-sm font-semibold"
											style={{ color: dashboardColors.text }}
										>
											{movement.name ?? fallbackNames[movement.type]}
										</p>
										<p className="m-0 text-xs" style={{ color: dashboardColors.muted }}>
											{formatLocalDate(movement.date)}
											{exceeds ? (
												<Chip className="ml-2" tone="danger">
													Excede
												</Chip>
											) : null}
										</p>
									</div>
									<div className="shrink-0 text-right tabular-nums">
										<p
											className="m-0 text-sm font-semibold"
											style={{ color: dashboardColors.text }}
										>
											{movement.amount > 0 ? "+" : ""}
											{currency.format(movement.amount)}
										</p>
										<p
											className="m-0 text-xs"
											style={{
												color:
													movement.balance < 0 ? "#ff4d6d" : dashboardColors.muted,
											}}
										>
											Saldo {currency.format(movement.balance)}
										</p>
									</div>
									{movement.budgetId ? (
										<div className="flex w-full justify-end">
											<ShortfallDismissButton
												budgetId={movement.budgetId}
												month={movement.date.slice(0, 7)}
											/>
										</div>
									) : null}
								</li>
							);
						})}
					</ul>
				</DialogBody>
			</DialogContent>
		</Dialog>
	);
}
