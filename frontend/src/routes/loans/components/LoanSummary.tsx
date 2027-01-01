import type { ReactNode } from "react";
import type { IconType } from "react-icons";
import { LuCalendarClock, LuCircleCheck, LuReceiptText, LuWallet } from "react-icons/lu";
import { PreferredMoneyAmount } from "@/components/currency/PreferredMoneyAmount";
import { Card } from "@/components/ui/Card";
import { AuroraTile } from "@/components/ui/GlassDialog";
import { cn } from "@/lib/utils";
import type { ActiveLoansSummary } from "./loan-summary";

function LoanStat({
	className,
	hero = false,
	icon: Icon,
	label,
	children,
}: {
	className?: string;
	hero?: boolean;
	icon: IconType;
	label: string;
	children: ReactNode;
}) {
	return (
		<div className={cn("flex items-center gap-3", className)}>
			<AuroraTile size={hero ? 42 : 36}>
				<Icon className={hero ? "size-5" : "size-4"} />
			</AuroraTile>
			<div className="flex flex-col gap-0.5">
				<dt className="text-muted-foreground text-xs font-semibold">{label}</dt>
				<dd
					className={cn(
						"m-0 font-bold tracking-tight whitespace-nowrap tabular-nums",
						hero ? "text-2xl sm:text-3xl" : "text-lg sm:text-xl",
					)}
				>
					{children}
				</dd>
			</div>
		</div>
	);
}

/** Totals of the active loans: what is left, what settles them today and the monthly installments. */
export function LoanSummary({ summary }: { summary: ActiveLoansSummary }) {
	return (
		<Card className="gap-3 p-4 [--card-spacing:--spacing(4)] sm:p-5" variant="glass">
			{/* Columns follow the amounts and the card width, so a large total never runs over its neighbor. */}
			<div className="@container">
				<dl className="m-0 grid grid-cols-[minmax(max-content,1fr)_1fr] gap-x-4 gap-y-5 @4xl:grid-cols-[repeat(4,auto)] @4xl:justify-between">
					<LoanStat className="col-span-2 @lg:col-span-1" hero icon={LuWallet} label="Restante">
						<PreferredMoneyAmount values={summary.remainingTotal} />
					</LoanStat>
					<LoanStat className="col-span-2 @lg:col-span-1" icon={LuCircleCheck} label="Para quitar">
						<PreferredMoneyAmount values={summary.remainingPrincipal} />
					</LoanStat>
					<LoanStat icon={LuReceiptText} label="Parcelas por mês">
						<PreferredMoneyAmount values={summary.installmentAmount} />
					</LoanStat>
					<LoanStat icon={LuCalendarClock} label="Meses restantes">
						{summary.remainingInstallments}
					</LoanStat>
				</dl>
			</div>
			<p className="text-muted-foreground m-0 text-xs">
				Quitação estimada pelo saldo devedor de hoje; confirme condições e valor com o credor.
			</p>
		</Card>
	);
}
