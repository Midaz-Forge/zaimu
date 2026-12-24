import { formatAssetAmount } from "@/lib/format-currency";
import type { CashbackReward } from "./use-cashback";

/** Amount received, or the expected one in the asset it falls in; in the purchase currency while there is no quote for the asset. */
export function CashbackAmount({ reward }: { reward: CashbackReward }) {
	const amount = reward.receivedAmount ?? reward.expectedAmount;
	return (
		<span className="font-semibold tabular-nums">
			{amount === null
				? `${formatAssetAmount(Number(reward.sourceAmount), reward.sourceCurrency)} em ${reward.assetCode}`
				: formatAssetAmount(amount, reward.assetCode)}
		</span>
	);
}
