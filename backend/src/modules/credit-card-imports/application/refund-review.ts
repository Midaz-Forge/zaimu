import {
	addBookChargeRefund,
	anticipableInstallmentNumbers,
	anticipateBookInstallments,
	bookRefundPolicyContext,
	type CreditBook,
	linkBookAnticipation,
} from "@zaimu/finance/credit-book";
import { distributePurchaseCents } from "@zaimu/finance/credit-purchase";
import { isImportedAnticipationDiscount } from "@zaimu/finance/credit-refund";
import {
	correctedRefundInstallments,
	importedAnticipation,
	withImportedAnticipation,
	withoutImportedAnticipation,
} from "@zaimu/finance/imported-anticipation";
import { bankHeldRefunds } from "~/modules/bank-sync/application/refund-stores";
import {
	bindReviewedInstallments,
	refreshAppliedSnapshots,
	settleExternalReview,
} from "~/modules/bank-sync/application/review-tracking";
import {
	mutateCreditBook,
	newBookPurchase,
	readCreditBook,
} from "~/modules/creditCards/application/normalized-credit-book";
import { isStatementCharge } from "~/modules/creditCards/application/normalized-refunds";
import { normalizeTags } from "~/modules/tags/application/tag-assignments";
import { HttpException } from "~/shared/errors";
import { db, executeStatement, queryRaw, queryRows, withRawTransaction } from "~/shared/infra/sql";
import {
	approveImportedRefund,
	existingImportedRefund,
	isBankSyncIdentity,
} from "../domain/existing-imported-refund";
import { getFinancingSource } from "../domain/financing-source-reference";
import type { RefundImportReviewDTO } from "../infra/elysia/CreditCardImportsDTO";
import { absorbedAnticipations } from "./absorbed-anticipations";
import type { ImportReviewProgress } from "./import-review-progress";
import {
	approveItems,
	cleanupItemTags,
	combinePendingAnticipationRefunds,
	getImport,
	getPotentialDuplicates,
	markStatementAsFullySynced,
} from "./import-service";

type StoredReview = RefundImportReviewDTO & { sourceExternalId?: string };
type RefundItem = Record<string, unknown> & {
	id: string;
	description: string;
	installmentAmount: number;
	purchaseDate: Date;
	externalId: string;
	time: string | null;
	refundReview: StoredReview | null;
};
type PendingSource = Record<string, unknown> & {
	id: string;
	description: string;
	installmentAmount: number;
	isStatementCharge: boolean;
	externalId: string;
	purchaseDate: Date;
	installments: number;
	totalAmount: number;
	storeName: string | null;
	currentInstallment: number;
	reconciledCreditPurchaseId: string | null;
	metadataMissing: string[];
};

async function pendingSource(importId: string, sourceId: string) {
	const [source] = await queryRaw<PendingSource>(
		`SELECT * FROM "CreditCardImportItem" WHERE "id"=$1 AND "creditCardImportId"=$2`,
		[sourceId, importId],
	);
	if (
		!source ||
		Number(source.installmentAmount) <= 0 ||
		source.isStatementCharge ||
		importedAnticipation(source.description) ||
		getFinancingSource(source.description)
	)
		throw new HttpException("Compra original pendente não encontrada", 409);
	return source;
}

async function pendingAnticipation(importId: string, anticipationItemId: string, refundId: string) {
	const [anticipation] = await queryRaw<PendingSource>(
		`SELECT * FROM "CreditCardImportItem" WHERE "id"=$1 AND "creditCardImportId"=$2`,
		[anticipationItemId, importId],
	);
	if (
		!anticipation ||
		Number(anticipation.installmentAmount) <= 0 ||
		anticipation.isStatementCharge ||
		!importedAnticipation(anticipation.description)
	)
		throw new HttpException("Antecipação pendente não encontrada", 409);
	const absorbingRefundId = (await absorbedAnticipations(importId)).get(anticipationItemId);
	if (absorbingRefundId && absorbingRefundId !== refundId)
		throw new HttpException("Antecipação já vinculada a outro reembolso pendente", 409);
	return anticipation;
}

function assertReview(data: RefundImportReviewDTO) {
	if (Boolean(data.purchaseId) === Boolean(data.purchase))
		throw new HttpException("Vincule ou reconstrua a compra original", 400);
	if (data.anticipationItemId && !data.anticipate)
		throw new HttpException("Antecipação absorvida requer opção de antecipar parcelas", 400);
	if (
		data.purchase &&
		(!data.purchase.description.trim() ||
			!Number.isFinite(data.purchase.totalAmount) ||
			data.purchase.totalAmount <= 0 ||
			!Number.isInteger(data.purchase.installments) ||
			data.purchase.installments < 1 ||
			data.purchase.installments > 48 ||
			!/^\d{4}-\d{2}-\d{2}$/.test(data.purchase.purchaseDate) ||
			Number.isNaN(Date.parse(data.purchase.purchaseDate)) ||
			new Date(data.purchase.purchaseDate).toISOString().slice(0, 10) !== data.purchase.purchaseDate)
	)
		throw new HttpException("Revise os dados da compra original", 400);
}

async function lockRefund(userId: string, importId: string, itemId: string) {
	await queryRaw(`SELECT "id" FROM "CreditCardImport" WHERE "id"=$1 AND "userId"=$2 FOR UPDATE`, [
		importId,
		userId,
	]);
	const imported = await getImport(userId, importId);
	if (imported.status !== "PENDING") throw new HttpException("Importação já aprovada", 409);
	await combinePendingAnticipationRefunds(userId, importId);
	const [item] = await queryRaw<RefundItem>(
		`SELECT * FROM "CreditCardImportItem" WHERE "id"=$1 AND "creditCardImportId"=$2 FOR UPDATE`,
		[itemId, importId],
	);
	if (!item || Number(item.installmentAmount) >= 0)
		throw new HttpException("Reembolso importado não encontrado", 404);
	return { imported, item };
}

const isDiscount = (item: RefundItem) =>
	isImportedAnticipationDiscount(withoutImportedAnticipation(item.description));

/** Refunds this item can never be, because another bank record already is them. */
const heldRefunds = async (userId: string, item: RefundItem) =>
	isBankSyncIdentity(item.externalId) ? bankHeldRefunds(userId) : new Set<string>();

/** Bills on the credit's invoice the installments the bank anticipated and the card still has ahead. */
function anticipateRemaining(book: CreditBook, purchaseId: string, creditDate: string, count?: number) {
	const total = book.purchases.find(p => p.id === purchaseId)!.installmentAmountsCents.length;
	const installmentNumbers = anticipableInstallmentNumbers(book, purchaseId, creditDate).filter(
		number => count === undefined || number > total - count,
	);
	if (installmentNumbers.length)
		anticipateBookInstallments(book, purchaseId, { anticipationDate: creditDate, installmentNumbers });
}

/** Applies the review to the book and returns the purchase refund it became, new or already registered. */
function applyReview(
	book: CreditBook,
	item: RefundItem,
	data: StoredReview,
	heldRefundIds: ReadonlySet<string>,
	source?: PendingSource,
	anticipation?: PendingSource,
) {
	if (book.charges.some(charge => charge.id === data.purchaseId)) {
		if (data.anticipate || data.policy === "CANCEL_FUTURE_INSTALLMENTS")
			throw new HttpException("Encargos não têm parcelas", 400);
		addBookChargeRefund(book, data.purchaseId!, {
			amount: Math.abs(Number(item.installmentAmount)),
			creditDate: data.refundDate ?? new Date(item.purchaseDate).toISOString().slice(0, 10),
			externalId: item.externalId,
			time: item.time,
		});
		return undefined;
	}
	const purchase = source
		? {
				description: source.description,
				installments: source.installments,
				purchaseDate: new Date(source.purchaseDate).toISOString().slice(0, 10),
				storeName: source.storeName,
				tags: [],
				totalAmount: Number(source.totalAmount),
			}
		: data.purchase;
	const p = purchase
		? newBookPurchase(book, {
				...purchase,
				storeName: purchase.storeName ?? null,
				tags: normalizeTags(purchase.tags),
			})
		: book.purchases.find(p => p.id === data.purchaseId);
	if (!p) throw new HttpException("Compra original não encontrada", 409);
	const creditDate = data.refundDate ?? new Date(item.purchaseDate).toISOString().slice(0, 10);
	if (data.purchaseId && p.purchaseDate.slice(0, 10) > creditDate)
		throw new HttpException("A compra original não pode ser posterior ao reembolso", 400);
	if (source)
		p.installmentAmountsCents = distributePurchaseCents(
			p.totalAmountCents,
			source.installments,
			new Map([[source.currentInstallment, Math.round(Number(source.installmentAmount) * 100)]]),
			book.card.installmentRemainderOnFirst,
		);
	const absorbedParts = anticipation ? importedAnticipation(anticipation.description) : undefined;
	const effectiveDescription = absorbedParts
		? withImportedAnticipation(withoutImportedAnticipation(item.description), absorbedParts)
		: item.description;
	if (importedAnticipation(effectiveDescription)) {
		p.installmentAmountsCents = correctedRefundInstallments(
			effectiveDescription,
			p.installmentAmountsCents,
		);
		p.totalAmountCents = p.installmentAmountsCents.reduce((sum, amount) => sum + amount, 0);
		const start = p.installmentAmountsCents.length - importedAnticipation(effectiveDescription)!.length;
		p.installmentImportedNumbers = [
			...new Set([
				...(p.installmentImportedNumbers ?? []),
				...p.installmentAmountsCents.slice(start).map((_, index) => start + index + 1),
			]),
		];
		// Rows already booked for the purchase must follow the amounts the bank actually charged.
		for (const row of book.installments.filter(item => item.purchaseId === p.id)) {
			const amountCents = p.installmentAmountsCents[row.number - 1];
			if (amountCents === undefined) continue;
			row.amountCents = amountCents;
			row.hasImportedAmount = p.installmentImportedNumbers.includes(row.number);
		}
	}
	const amount = Math.abs(Number(item.installmentAmount));
	const credit = { amount, creditDate, externalId: item.externalId, heldRefundIds };
	const existing = existingImportedRefund(book, p.id, credit);
	if (existing) {
		// The credit is already on the card: only what the bank anticipated and is still ahead moves.
		const parts = importedAnticipation(effectiveDescription);
		if ((parts || data.anticipate) && existing.policy === "KEEP_INSTALLMENTS")
			anticipateRemaining(book, p.id, existing.creditDate, parts?.length);
		const refund = approveImportedRefund(book, p.id, credit);
		refund.time ??= item.time;
		if (parts || data.anticipate || refund.amountCents === p.totalAmountCents || isDiscount(item))
			linkBookAnticipation(book, refund);
		return refund.id;
	}
	const discount = isDiscount(item);
	const context = discount ? undefined : bookRefundPolicyContext(book, p.id, { amount, creditDate });
	// A rule set on the institution is its confirmed behavior and always wins over the review choice.
	const institutionPolicy = context?.needsDecision ? context.institutionPolicy : null;
	const fixedPolicy =
		institutionPolicy === "KEEP_INSTALLMENTS" || institutionPolicy === "CANCEL_FUTURE_INSTALLMENTS"
			? institutionPolicy
			: null;
	if (fixedPolicy && data.anticipationItemId)
		throw new HttpException("A regra da instituição não permite antecipar parcelas", 400);
	const anticipate =
		institutionPolicy === "ANTICIPATE_INSTALLMENTS" || (!institutionPolicy && Boolean(data.anticipate));
	// Without installments ahead the anticipation is already on the card, and only its credit is missing.
	const installmentNumbers = anticipate ? anticipableInstallmentNumbers(book, p.id, creditDate) : [];
	if (installmentNumbers.length) {
		const { refund } = anticipateBookInstallments(book, p.id, {
			allowCreditAboveAnticipated: true,
			anticipationDate: creditDate,
			discount: amount,
			installmentNumbers,
		});
		if (!refund) throw new HttpException("Informe o crédito da antecipação", 400);
		refund.externalId = item.externalId;
		refund.time = item.time ?? refund.time;
		return refund.id;
	}
	const refund = approveImportedRefund(book, p.id, {
		...credit,
		policy: discount || anticipate ? "KEEP_INSTALLMENTS" : (fixedPolicy ?? data.policy),
	});
	refund.time = item.time ?? refund.time;
	if (discount || anticipate) linkBookAnticipation(book, refund);
	return refund.id;
}

/** Saving previews a detached book; no financial changes or institution policy are persisted. */
export async function saveRefundReview(
	userId: string,
	importId: string,
	itemId: string,
	data: RefundImportReviewDTO,
) {
	assertReview(data);
	return withRawTransaction(async () => {
		const { imported, item } = await lockRefund(userId, importId, itemId);
		const source = data.purchaseId?.startsWith("pending:")
			? await pendingSource(importId, data.purchaseId.slice(8))
			: undefined;
		const anticipation = data.anticipationItemId
			? await pendingAnticipation(importId, data.anticipationItemId, item.id)
			: undefined;
		try {
			applyReview(
				structuredClone(await readCreditBook(userId, imported.creditCardId)),
				item,
				data,
				await heldRefunds(userId, item),
				source,
				anticipation,
			);
		} catch (error) {
			if (error instanceof RangeError) throw new HttpException(error.message, 400);
			throw error;
		}
		const stored: StoredReview = { ...data, ...(source && { sourceExternalId: source.externalId }) };
		await executeStatement(
			db.sql.public.CreditCardImportItem.update({ refundReview: stored, updatedAt: new Date() })
				.where((f, fn) => fn.eq(f.id, item.id))
				.build(),
		);
		return { refundReview: data };
	});
}

/** Explicit approval revalidates the saved draft under the import and card locks. */
export async function approveReviewedRefund(
	userId: string,
	importId: string,
	itemId: string,
	supplied?: RefundImportReviewDTO,
): Promise<{ created: number } & ImportReviewProgress> {
	return withRawTransaction(async () => {
		const { imported, item } = await lockRefund(userId, importId, itemId);
		const removedItemIds = [item.id];
		const data: StoredReview | null = supplied ?? item.refundReview;
		if (!data) throw new HttpException("Salve a revisão do reembolso antes de aprovar", 409);
		assertReview(data);
		const anticipation = data.anticipationItemId
			? await pendingAnticipation(importId, data.anticipationItemId, item.id)
			: undefined;
		let purchaseId = data.purchaseId;
		if (purchaseId?.startsWith("pending:")) {
			const [source] = await queryRaw<PendingSource>(
				`SELECT * FROM "CreditCardImportItem" WHERE "id"=$1 AND "creditCardImportId"=$2`,
				[purchaseId.slice(8), importId],
			);
			let externalId = data.sourceExternalId;
			if (source) {
				await pendingSource(importId, source.id);
				const duplicates = await getPotentialDuplicates(imported.creditCardId, [source], importId);
				if (duplicates.has(source.id) || source.metadataMissing.length)
					throw new HttpException("Concilie e complete a compra original antes de aprovar", 409);
				externalId = source.externalId;
				removedItemIds.push(...(await approveItems(userId, importId, source.id)).removedItemIds);
			}
			const [root] = externalId
				? await queryRaw<{ id: string }>(
						`SELECT p."id" FROM "CreditPurchaseRecord" p LEFT JOIN "CreditPurchaseImportIdentity" i ON i."purchaseId"=p."id" WHERE (p."externalId"=$1 OR i."externalId"=$1) AND p."creditCardId"=$2 LIMIT 1`,
						[externalId, imported.creditCardId],
					)
				: [];
			if (!root) throw new HttpException("Compra original não encontrada", 409);
			purchaseId = root.id;
		}
		const held = await heldRefunds(userId, item);
		let refundId: string | undefined;
		await mutateCreditBook(userId, imported.creditCardId, book => {
			refundId = applyReview(book, item, { ...data, purchaseId }, held, undefined, anticipation);
			const absorbed = book.anticipations?.find(row => row.refundId === refundId);
			if (anticipation && absorbed) absorbed.externalId ??= anticipation.externalId;
		});
		// A reconstructed original is identified by the refund it just received.
		const refundedId =
			purchaseId ??
			(await readCreditBook(userId, imported.creditCardId)).refunds.find(
				refund => refund.externalId === item.externalId,
			)?.purchaseId;
		// A refunded charge is not a purchase: there are no installments to bind.
		if (refundedId && !(await isStatementCharge(refundedId))) {
			await bindReviewedInstallments(item.id, refundedId);
			if (anticipation) await bindReviewedInstallments(anticipation.id, refundedId);
		}
		// The refund may keep the identity of the file that registered it first, so it is linked by its own id.
		if (refundId) {
			await settleExternalReview(item.id, "REFUND", refundId);
			await refreshAppliedSnapshots(userId, refundId);
		}
		const itemsToDelete = anticipation ? [item.id, anticipation.id] : [item.id];
		if (anticipation) removedItemIds.push(anticipation.id);
		await cleanupItemTags(itemsToDelete);
		for (const id of itemsToDelete) {
			await executeStatement(
				db.sql.public.CreditCardImportItem.delete()
					.where((f, fn) => fn.eq(f.id, id))
					.build(),
			);
		}
		const [{ remaining }] = await queryRows(
			db.sql.public.CreditCardImportItem.select((_f, fn) => ({
				remaining: fn.raw`count(*)::int`.returns("pg/int4@1"),
			}))
				.where((f, fn) => fn.eq(f.creditCardImportId, importId))
				.build(),
		);
		if (remaining === 0) {
			await executeStatement(
				db.sql.public.CreditCardImport.update({ status: "APPROVED", updatedAt: new Date() })
					.where((f, fn) => fn.eq(f.id, importId))
					.build(),
			);
			await markStatementAsFullySynced(imported);
		}
		return { created: 1, finished: remaining === 0, pendingItemCount: remaining, removedItemIds };
	});
}
