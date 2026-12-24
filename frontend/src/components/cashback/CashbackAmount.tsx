import { formatAssetAmount } from "@/lib/format-currency";
import type { CashbackReward } from "./use-cashback";

/** Expected amount in the asset it falls in; in the purchase currency while there is no quote for the asset. */
export function CashbackAmount({ reward }: { reward: CashbackReward }) {
	return (
		<span className="font-semibold tabular-nums">
			{reward.expectedAmount === null
				? `${formatAssetAmount(Number(reward.sourceAmount), reward.sourceCurrency)} em ${reward.assetCode}`
				: formatAssetAmount(reward.expectedAmount, reward.assetCode)}
		</span>
	);
}
