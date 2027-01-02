export type RawQuery = <Row extends Record<string, unknown>>(
	text: string,
	values?: unknown[],
) => Promise<Row[]>;

/** The purchase that earned the cashback: a card purchase or an expense paid from an account. */
export type CashbackSource = { creditPurchaseId: string } | { transactionId: string };

/** AUTO: credited with the purchase. USER: confirmed by the user. LINKED: a deposit that exists on its own. */
export type CashbackCreditSource = "AUTO" | "LINKED" | "USER";

export interface CashbackRewardRow extends Record<string, unknown> {
	amount: string | null;
	assetCode: string;
	autoCredit: boolean;
	baseAmount: string;
	baseCurrency: string;
	cancelledAt: Date | null;
	creditPurchaseId: string | null;
	creditSource: CashbackCreditSource | null;
	creditTransactionId: string | null;
	destinationAccountId: string;
	estimatedDate: string | null;
	id: string;
	institutionId: string | null;
	/** Purchase made in a currency other than the card's or account's. */
	international: boolean;
	name: string;
	networkId: string | null;
	purchaseDate: string;
	rate: string;
	replacesCardCashback: boolean;
	ruleId: string | null;
	sourceAmount: string;
	transactionId: string | null;
	userId: string;
	/** Fixed yield percentage per period stored with the reward; null when it does not yield. */
	yieldFixedRate: string | null;
	yieldPeriod: string | null;
}

/** Dates and quantities as text: native amounts never cross into JavaScript numbers. */
export const rewardColumns = `"id","userId","creditPurchaseId","transactionId","institutionId","ruleId","name","rate"::text AS "rate","baseAmount"::text AS "baseAmount","baseCurrency",to_char("purchaseDate",'YYYY-MM-DD') AS "purchaseDate","sourceAmount"::text AS "sourceAmount","amount"::text AS "amount","assetCode","destinationAccountId","networkId",to_char("estimatedDate",'YYYY-MM-DD') AS "estimatedDate","replacesCardCashback","autoCredit","creditTransactionId","creditSource","cancelledAt","international","yieldPeriod"::text AS "yieldPeriod","yieldFixedRate"::text AS "yieldFixedRate"`;

export interface CashbackRefund extends Record<string, unknown> {
	amount: string;
	date: string;
	id: string;
}
