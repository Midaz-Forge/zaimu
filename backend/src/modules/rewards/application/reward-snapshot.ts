import { convertAssetAmount } from "~/modules/currencies/infra/asset-exchange";
import { HttpException } from "~/shared/errors";
import { queryRaw } from "~/shared/infra/sql";

/** Reward terms of one purchase-like record (card purchase or loan), independent of where they came from. */
export interface RewardTerms {
	cashbackAccountId: string | null;
	cashbackRate: number | null;
	/** Cashback percentage for purchases in a currency other than the card's; absent uses `cashbackRate`. */
	cashbackInternationalRate?: number | null;
	/** Points: `cashbackRate` is earned at each amount of this currency, instead of being a percentage. */
	cashbackSpendAmount?: number;
	cashbackSpendCurrency?: string;
	cashbackYieldPeriod?: "MONTHLY" | "YEARLY" | null;
	cashbackYieldReferencePercentage?: number | null;
	cashbackYieldReferenceRate?: number | null;
}

/** Asset held by a rewards account of the user; defaults to `fallback` when no account is chosen. */
export async function rewardAssetCode(
	accountId: string | null,
	userId: string,
	fallback: string,
): Promise<string> {
	if (!accountId) return fallback;
	const [account] = await queryRaw<{ assetCode: string }>(
		`SELECT r."assetCode" FROM "RewardsAccount" r JOIN "FinancialAccount" a ON a.id=r."financialAccountId" JOIN "FinancialAccountAsset" h ON h."financialAccountId"=a.id AND h."assetCode"=r."assetCode" WHERE a.id=$1 AND a."userId"=$2`,
		[accountId, userId],
	);
	if (!account) throw new HttpException("Conta de recompensa indisponível", 400);
	return account.assetCode;
}

/**
 * Fiat purchase inputs are numbers; multiplication starts from their decimal text. `rate` is earned at each
 * `per` of the total: a percentage by default.
 */
export function rewardPrincipal(total: number, rate: number, per = 100): string {
	if (
		!Number.isFinite(total) ||
		total < 0 ||
		!Number.isFinite(rate) ||
		rate < 0 ||
		!Number.isFinite(per) ||
		per <= 0
	)
		throw new HttpException("Valor de recompensa inválido", 400);
	const decimal = (value: number) => {
		const [coefficient, exponent = "0"] = String(value).toLowerCase().split("e");
		const [integer, fraction = ""] = coefficient.split(".");
		const scale = fraction.length - Number(exponent);
		return {
			digits: Math.max(scale, 0),
			units: BigInt(integer + fraction) * (scale < 0 ? 10n ** BigInt(-scale) : 1n),
		};
	};
	const left = decimal(total),
		right = decimal(rate);
	const text = (units: bigint, digits: number) => {
		const padded = units.toString().padStart(digits + 1, "0");
		return `${padded.slice(0, -digits)}.${padded.slice(-digits)}`;
	};
	if (per === 100) return text(left.units * right.units, left.digits + right.digits + 2);
	// Other divisors may not terminate: 18 digits is the most a conversion accepts.
	const divisor = decimal(per);
	const numerator = left.units * right.units * 10n ** BigInt(divisor.digits + 18);
	const denominator = divisor.units * 10n ** BigInt(left.digits + right.digits);
	return text((numerator * 2n + denominator) / (denominator * 2n), 18);
}

/**
 * Snapshot stored on a record when it is created: destination, amount in the reward asset and yield rule.
 * Later changes to the card or institution never rewrite it.
 */
export async function buildRewardSnapshot(
	terms: RewardTerms,
	currency: string,
	total: number,
	source: string,
	date: string,
	{
		convert = convertAssetAmount,
		purchaseCurrency = source,
	}: {
		convert?: typeof convertAssetAmount;
		/** Currency the purchase was made in; differs from the card's on international purchases. */
		purchaseCurrency?: string;
	} = {},
) {
	if (!terms.cashbackAccountId) return {};
	const international = purchaseCurrency !== source;
	const rate =
		international && terms.cashbackInternationalRate
			? terms.cashbackInternationalRate
			: terms.cashbackRate;
	if (!rate) return {};
	return {
		cashbackAccountId: terms.cashbackAccountId,
		cashbackAmount: await convert(
			rewardPrincipal(total, rate, terms.cashbackSpendAmount),
			source,
			terms.cashbackSpendCurrency ?? currency,
			date,
			{},
			currency,
		),
		cashbackCurrency: currency,
		cashbackYieldPeriod: terms.cashbackYieldPeriod,
		cashbackYieldReferencePercentage: terms.cashbackYieldReferencePercentage,
		cashbackYieldReferenceRate: terms.cashbackYieldReferenceRate,
	};
}
