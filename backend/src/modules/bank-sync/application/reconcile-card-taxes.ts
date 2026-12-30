import { creditBookEntries } from "@zaimu/finance/credit-book";
import { associatePurchaseAsFee } from "~/modules/credit-card-imports/application/associate-purchase-as-fee";
import { readCreditBook } from "~/modules/creditCards/application/normalized-credit-book";
import { getCardTaxRuleForCard, IOF_INTERNATIONAL_CODE } from "~/modules/taxes/card-tax-rules";
import { HttpException } from "~/shared/errors";
import {
	type CardTaxCharge,
	type CardTaxPurchase,
	matchCardTaxCharges,
	matchesCardTaxDescription,
} from "../domain/card-tax-match";

const feeCents = (amount: number | string) => Math.round(Number(amount) * 100);

/**
 * Pairs the card's IOF lines with the purchases that generated them. The bank books the tax either as a statement
 * charge or as a purchase titled "IOF"; both compete for the same purchase, so together they decide what is ambiguous.
 */
export async function planCardTaxFees(userId: string, creditCardId: string) {
	const rule = await getCardTaxRuleForCard(creditCardId, IOF_INTERNATIONAL_CODE);
	if (!rule) return [];
	const book = await readCreditBook(userId, creditCardId, false);
	const charges: CardTaxCharge[] = book.charges
		.filter(charge => charge.amountCents > 0 && !charge.refundedChargeId && !charge.isSettled)
		.map(charge => ({
			amountCents: charge.amountCents,
			date: charge.chargeDate,
			description: charge.description,
			id: charge.id,
			statementId: charge.statementId,
		}));
	const purchases = new Map<string, CardTaxPurchase>();
	const descriptions = new Map<string, string>();
	for (const entry of creditBookEntries(book)) {
		if (entry.entryKind !== "INSTALLMENT" || entry.isSettled || !entry.statementId) continue;
		const fees = entry.fees ?? [];
		if (matchesCardTaxDescription(entry.description, rule)) {
			if (entry.installments === 1 && !fees.length && !entry.hasRefund)
				charges.push({
					amountCents: feeCents(entry.installmentAmount),
					date: entry.purchaseDate,
					description: entry.description,
					id: entry.purchaseId,
					statementId: entry.statementId,
				});
			continue;
		}
		const key = `${entry.purchaseId}:${entry.statementId}`;
		if (purchases.has(key)) continue;
		descriptions.set(entry.purchaseId, entry.description);
		purchases.set(key, {
			fees: fees.map(fee => ({ amountCents: feeCents(fee.amount), name: fee.name })),
			hasNonFixedFee: fees.some(fee => fee.type !== "FIXED"),
			id: entry.purchaseId,
			purchaseDate: entry.purchaseDate,
			statementId: entry.statementId,
			totalCents: feeCents(entry.totalAmount),
		});
	}
	const chargesById = new Map(charges.map(charge => [charge.id, charge]));
	return matchCardTaxCharges(charges, [...purchases.values()], rule).map(match => ({
		...match,
		charge: chargesById.get(match.chargeId)!,
		purchaseDescription: descriptions.get(match.purchaseId)!,
	}));
}

/**
 * Moves each unambiguous IOF line into the purchase that generated it, as a fixed fee named by the rule. Runs only for cards whose
 * country and currency have an active jurisdiction rule (Brazil today).
 */
export async function autoAssociateCardTaxFees(userId: string, creditCardId: string) {
	let linked = 0;
	for (const match of await planCardTaxFees(userId, creditCardId)) {
		try {
			await associatePurchaseAsFee(userId, creditCardId, match.chargeId, match.purchaseId, {
				name: match.feeName,
			});
			linked++;
		} catch (error) {
			if (!(error instanceof HttpException) || ![400, 404, 409, 422].includes(error.statusCode))
				throw error;
		}
	}
	return linked;
}
