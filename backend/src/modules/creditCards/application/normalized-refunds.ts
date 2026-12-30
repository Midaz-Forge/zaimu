import {
	addAnticipatedBookRefund,
	addBookChargeRefund,
	addBookRefund,
	bookRefundPolicyContext,
	removeBookCharge,
	removeBookRefund,
	updateBookChargeRefund,
	updateBookRefund,
} from "@zaimu/finance/credit-book";
import type { RefundPolicy } from "@zaimu/finance/credit-refund";
import { currencyScale } from "@zaimu/finance/money";
import { calculateDebtSplitOrThrow } from "~/modules/debts/application";
import { HttpException } from "~/shared/errors";
import { queryRaw } from "~/shared/infra/sql";
import { mutateCreditBook, resolveBookPurchase } from "./normalized-credit-book";

type RefundDebtRule = Parameters<typeof addBookRefund>[2]["debtSplitRule"];

/** The people of a refund split can never receive more than the refunded amount. */
function assertRefundDebtRule(rule: RefundDebtRule, amountCents: number, currency: string | undefined) {
	if (!rule) return;
	const scale = currencyScale(currency);
	const split = calculateDebtSplitOrThrow(amountCents / scale, rule, currency ?? "BRL");
	const distributed = split.participants.reduce((sum, p) => sum + Math.round(p.amount * scale), 0);
	if (distributed > amountCents)
		throw new HttpException("O rateio do reembolso excede o valor reembolsado", 400);
}

/** Charge refunds are plain credits: no installment plan, policy or debt split applies to them. */
function assertPlainChargeRefund(input: {
	anticipate?: boolean;
	canceledInstallmentNumbers?: number[];
	debtSplitRule?: RefundDebtRule;
}) {
	if (input.anticipate || input.canceledInstallmentNumbers?.length || input.debtSplitRule)
		throw new HttpException("Encargos não permitem parcelamento nem rateio", 400);
}

export interface RefundMutationContext {
	cardId: string;
	purchaseId: string;
	userId: string;
}
export async function createNormalizedRefund(
	context: RefundMutationContext,
	input: {
		amount?: number;
		creditDate?: string;
		policy?: RefundPolicy;
		canceledInstallmentNumbers?: number[];
		debtSplitRule?: RefundDebtRule;
		/** Anticipate the open installments into the refund's invoice before crediting it. */
		anticipate?: boolean;
	},
) {
	return mutateCreditBook(context.userId, context.cardId, book => {
		const purchaseId = resolveBookPurchase(book, context.purchaseId).id;
		const { anticipate, debtSplitRule, ...refund } = input;
		const policyContext = bookRefundPolicyContext(book, purchaseId, {
			amount: refund.amount,
			creditDate: refund.creditDate,
		});
		const institutionPolicy = policyContext.needsDecision ? policyContext.institutionPolicy : null;
		const shouldAnticipate = institutionPolicy
			? institutionPolicy === "ANTICIPATE_INSTALLMENTS"
			: Boolean(anticipate);
		const created = shouldAnticipate
			? addAnticipatedBookRefund(book, purchaseId, {
					amount: refund.amount,
					creditDate: refund.creditDate,
				})
			: addBookRefund(book, purchaseId, refund);
		assertRefundDebtRule(debtSplitRule, created.amountCents, book.card.currency);
		created.debtSplitRule = debtSplitRule ?? null;
		return created;
	});
}
export async function editNormalizedRefund(
	context: RefundMutationContext,
	refundId: string,
	changes: {
		amount?: number;
		creditDate?: string;
		canceledInstallmentNumbers?: number[];
		debtSplitRule?: RefundDebtRule;
	},
) {
	return mutateCreditBook(context.userId, context.cardId, book => {
		const refund = updateBookRefund(
			book,
			resolveBookPurchase(book, context.purchaseId).id,
			refundId,
			changes,
		);
		assertRefundDebtRule(refund.debtSplitRule, refund.amountCents, book.card.currency);
		return refund;
	});
}
export async function deleteNormalizedRefund(context: RefundMutationContext, refundId: string) {
	return mutateCreditBook(context.userId, context.cardId, book =>
		removeBookRefund(book, resolveBookPurchase(book, context.purchaseId).id, refundId),
	);
}

/** Refund routes address purchases and statement charges by the same ID; this tells them apart. */
export async function isStatementCharge(id: string) {
	const rows = await queryRaw(`SELECT "id" FROM "CreditStatementCharge" WHERE "id"=$1`, [id]);
	return rows.length > 0;
}

/** Here `context.purchaseId` is the refunded charge. */
export async function createChargeRefund(
	context: RefundMutationContext,
	input: Parameters<typeof createNormalizedRefund>[1],
) {
	assertPlainChargeRefund(input);
	return mutateCreditBook(context.userId, context.cardId, book =>
		addBookChargeRefund(book, context.purchaseId, input),
	);
}
export async function editChargeRefund(
	context: RefundMutationContext,
	refundId: string,
	changes: Parameters<typeof editNormalizedRefund>[2],
) {
	assertPlainChargeRefund(changes);
	return mutateCreditBook(context.userId, context.cardId, book =>
		updateBookChargeRefund(book, context.purchaseId, refundId, changes),
	);
}
export async function deleteChargeRefund(context: RefundMutationContext, refundId: string) {
	return mutateCreditBook(context.userId, context.cardId, book => {
		if (!book.charges.some(ch => ch.id === refundId && ch.refundedChargeId === context.purchaseId))
			throw new HttpException("Reembolso não encontrado", 404);
		removeBookCharge(book, refundId);
	});
}
