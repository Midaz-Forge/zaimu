import type { NormalizedRecord } from "./normalize";
import type { RemoteBill } from "./remote";

export interface CardBillPayments {
	creditCardId: string;
	bills: readonly RemoteBill[];
}

const REALIZED_VALUE_TYPE = "VALOR_PAGAMENTO_FATURA_REALIZADO";

/**
 * Matches a bank-account `PAYMENT` outflow against the credit-card bill payments reported by the bank
 * under the same connection. Returns the `creditCardId` only when a single card matches on exact date,
 * amount and currency; returns `null` when none or multiple cards match.
 */
export function matchBillPaymentCard(
	remote: Pick<NormalizedRecord, "operation" | "amount" | "date" | "currency">,
	cards: readonly CardBillPayments[],
): string | null {
	if (remote.operation !== "PAYMENT" || remote.amount >= 0) return null;
	const targetCents = Math.round(Math.abs(remote.amount) * 100);
	if (targetCents <= 0) return null;
	const targetCurrency = remote.currency.toUpperCase();
	const matched = new Set<string>();
	for (const card of cards) {
		for (const bill of card.bills) {
			for (const payment of bill.payments ?? []) {
				if (payment.valueType && payment.valueType !== REALIZED_VALUE_TYPE) continue;
				if (payment.currency && payment.currency.toUpperCase() !== targetCurrency) continue;
				if (payment.date !== remote.date) continue;
				if (Math.round(Math.abs(payment.amount) * 100) !== targetCents) continue;
				matched.add(card.creditCardId);
				break;
			}
			if (matched.has(card.creditCardId)) break;
		}
	}
	return matched.size === 1 ? [...matched][0]! : null;
}
