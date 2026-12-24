import { statementEntryKind } from "@zaimu/finance/credit-card";
import { isGenericImportedRefund } from "@zaimu/finance/credit-refund";
import { isInvoicePayment } from "./invoice-payment";

/** Merchant-labelled credits ("Reembolso UBER", "Estorno LOJA") are refunds whatever sign the source shows. */
export function isRefundDescription(description: string) {
	return isGenericImportedRefund(description) || /^(?:reembolso|estorno)\b/iu.test(description.trim());
}

export type CardEntryKind = "BALANCE" | "CHARGE" | "EMPTY" | "PAYMENT" | "PURCHASE" | "REFUND";

/** What a card line is, the same for a statement file and for a bank record. Purchases are positive. */
export function cardEntryKind(description: string, amount: number): CardEntryKind {
	if (amount === 0) return "EMPTY";
	if (isInvoicePayment(description)) return "PAYMENT";
	const kind = statementEntryKind(description);
	if (kind === "BALANCE") return "BALANCE";
	if (amount < 0 || isRefundDescription(description)) return "REFUND";
	return kind;
}
