import { formatAsset } from "@zaimu/finance/asset-amount";
import { Fragment, type ReactNode } from "react";
import type { FinancialFee } from "@/lib/api";
import { cn } from "@/lib/utils";

export function MoneyFees({
	className,
	fees,
	currency,
	renderNetwork,
}: {
	className?: string;
	fees?: FinancialFee[];
	currency?: string;
	/** Resolves a fee's network id to its name; omitted where no catalog is available. */
	renderNetwork?: (networkId: string) => ReactNode;
}) {
	if (!fees?.length) return null;
	return (
		<p className={cn("text-muted-foreground text-right text-xs", className)}>
			{fees.map((fee, index) => (
				<Fragment key={index}>
					{index > 0 ? " + " : null}
					{fee.name}:{" "}
					{fee.type === "PERCENTAGE"
						? `${new Intl.NumberFormat("pt-BR").format(Number(fee.amount))}%`
						: formatAsset(fee.amount, fee.assetCode ?? currency ?? "BRL")}
					{fee.networkId && renderNetwork ? (
						<>
							{" ("}
							{renderNetwork(fee.networkId)}
							{")"}
						</>
					) : null}
				</Fragment>
			))}
		</p>
	);
}
