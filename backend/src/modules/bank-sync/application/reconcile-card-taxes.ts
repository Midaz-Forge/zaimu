import { creditBookEntries } from "@zaimu/finance/credit-book";
import { associatePurchaseAsFee } from "~/modules/credit-card-imports/application/associate-purchase-as-fee";
import { readCreditBook } from "~/modules/creditCards/application/normalized-credit-book";
import { getCardTaxRuleForCard, IOF_INTERNATIONAL_CODE } from "~/modules/taxes/card-tax-rules";
import { HttpException } from "~/shared/errors";
import { type CardTaxPurchase, matchCardTaxCharges } from "../domain/card-tax-match";

const feeCents = (amount: number | string) => Math.round(Number(amount) * 100);

/**
 * Moves a bank-synced IOF charge into the purchase that generated it as a fixed fee. Runs only for cards whose
 * country and currency have an active jurisdiction rule (Brazil today), and only for unambiguous matches.
 */
export async function autoAssociateCardTaxFees(userId: string, creditCardId: string) {
	const rule = await getCardTaxRuleForCard(creditCardId, IOF_INTERNATIONAL_CODE);
	if (!rule) return 0;
	const book = await readCreditBook(userId, creditCardId, false);
	const charges = book.charges
		.filter(charge => charge.amountCents > 0 && !charge.refundedChargeId && !charge.isSettled)
		.map(charge => ({
			amountCents: charge.amountCents,
			date: charge.chargeDate,
			description: charge.description,
			id: charge.id,
			statementId: charge.statementId,
		}));
	if (!charges.length) return 0;
	const purchases = new Map<string, CardTaxPurchase>();
	for (const entry of creditBookEntries(book)) {
		if (entry.entryKind !== "INSTALLMENT" || entry.isSettled || !entry.statementId) continue;
		const key = `${entry.purchaseId}:${entry.statementId}`;
		if (purchases.has(key)) continue;
		const fees = (entry.fees ?? []).map(fee => ({
			amountCents: feeCents(fee.amount),
			name: fee.name,
			type: fee.type,
		}));
		purchases.set(key, {
			fees: fees.map(({ amountCents, name }) => ({ amountCents, name })),
			hasNonFixedFee: fees.some(fee => fee.type !== "FIXED"),
			id: entry.purchaseId,
			purchaseDate: entry.purchaseDate,
			statementId: entry.statementId,
			totalCents: Math.round(entry.totalAmount * 100),
		});
	}
	const matches = matchCardTaxCharges(charges, [...purchases.values()], rule);
	let linked = 0;
	for (const match of matches) {
		try {
			await associatePurchaseAsFee(userId, creditCardId, match.chargeId, match.purchaseId);
			linked++;
		} catch (error) {
			if (
				!(error instanceof HttpException) ||
				![400, 404, 409, 422].includes(error.statusCode) ||
				error.statusCode >= 500
			)
				throw error;
		}
	}
	return linked;
}
