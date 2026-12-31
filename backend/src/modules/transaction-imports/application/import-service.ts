import { assertBalanceAccountOwnership } from "~/modules/auth";
import { settleExternalReview } from "~/modules/bank-sync/application/review-tracking";
import { recalculateStatementPayments } from "~/modules/creditCards/application/statement-payments";
import { financialAccountCurrency } from "~/modules/currencies/application/financial-money";
import { followPaymentTransaction } from "~/modules/loans/application/loan-payment-transactions";
import { confirmCashbackFromImport } from "~/modules/rewards/application/cashback-actions";
import { refreshCashback } from "~/modules/rewards/application/reconcile-cashback";
import { resolveStore } from "~/modules/stores/application/resolve-store";
import { getTagsByEntity, normalizeTags, tagEntityType } from "~/modules/tags/application/tag-assignments";
import {
	releaseSeparatedHistory,
	restoreSeparatedHistory,
} from "~/modules/transactions/application/separated-history";
import { HttpException } from "~/shared/errors";
import {
	db,
	numeric,
	queryFirst,
	queryRaw,
	queryRows,
	type SqlExecutor,
	withRawTransaction,
} from "~/shared/infra/sql";
import { importedMoney } from "./imported-money";

const importItemTagEntityType = "TRANSACTION_IMPORT_ITEM";
type TransactionType = "INCOME" | "EXPENSE" | "TRANSFER";
type ImportItemType = TransactionType | "YIELD";
/** A transfer with another person has only one account of the user: the other side is theirs, never missing. */
async function isPersonTransferSide(
	item: {
		destinationFinancialAccountId: string | null;
		originFinancialAccountId: string | null;
		reconciledTransactionId?: string | null;
		type: ImportItemType;
	},
	userId: string,
) {
	if (
		item.type !== "TRANSFER" ||
		!item.reconciledTransactionId ||
		Boolean(item.originFinancialAccountId) === Boolean(item.destinationFinancialAccountId)
	)
		return false;
	const rows = await queryRaw(
		`SELECT 1 FROM "Transaction" WHERE "id"=$1 AND "userId"=$2 AND "type"='TRANSFER' AND "counterpartTransactionId" IS NOT NULL`,
		[item.reconciledTransactionId, userId],
	);
	return rows.length > 0;
}

export async function validateItemAccounts(
	item: {
		destinationFinancialAccountId: string | null;
		originFinancialAccountId: string | null;
		reconciledTransactionId?: string | null;
		type: ImportItemType;
	},
	userId: string,
) {
	if (await isPersonTransferSide(item, userId)) {
		await assertBalanceAccountOwnership(
			(item.originFinancialAccountId ?? item.destinationFinancialAccountId)!,
			userId,
		);
		return;
	}
	if (item.type === "INCOME" || item.type === "YIELD") {
		if (!item.destinationFinancialAccountId) throw new HttpException("Selecione a conta de destino", 400);
		await assertBalanceAccountOwnership(item.destinationFinancialAccountId, userId, {
			allowCashback: true,
			allowPoints: true,
		});
		return;
	}
	if (!item.originFinancialAccountId) throw new HttpException("Selecione a conta de origem", 400);
	await assertBalanceAccountOwnership(item.originFinancialAccountId, userId, {
		allowCashback: true,
		allowPoints: true,
	});
	if (item.type === "TRANSFER") {
		if (!item.destinationFinancialAccountId) throw new HttpException("Selecione a conta de destino", 400);
		if (item.destinationFinancialAccountId === item.originFinancialAccountId)
			throw new HttpException("Escolha contas diferentes para a transferência", 400);
		await assertBalanceAccountOwnership(item.destinationFinancialAccountId, userId, {
			allowPoints: true,
		});
	}
}

export async function assertCreditCardStatementOwnership(paymentCreditCardId: string, userId: string) {
	const card = await queryFirst(
		db.sql.public.CreditCard.innerJoin(db.sql.public.FinancialAccount, (f, fn) =>
			fn.eq(f.CreditCard.financialAccountId, f.FinancialAccount.id),
		)
			.select(f => ({ id: f.CreditCard.id }))
			.where((f, fn) =>
				fn.and(fn.eq(f.CreditCard.id, paymentCreditCardId), fn.eq(f.FinancialAccount.userId, userId)),
			)
			.build(),
	);
	if (!card) throw new HttpException("Cartão não encontrado", 404);
}

export interface ImportItemToApprove {
	amount: number;
	paymentCreditCardId: string | null;
	date: Date;
	description: string | null;
	destinationAmount?: number | string | null;
	destinationFinancialAccountId: string | null;
	externalId: string | null;
	fees?: unknown;
	id: string;
	isHidden: boolean;
	isReconciled: boolean;
	originFinancialAccountId: string | null;
	reconciledImportItemId: string | null;
	reconciledTransactionId: string | null;
	storeName: string | null;
	time: string | null;
	transferCounterpartExternalId: string | null;
	type: ImportItemType;
}

export interface ReconciledImportTarget {
	debtTarget: { transactionId: string } | { transactionImportItemId: string };
	entityId: string;
	entityType: typeof tagEntityType.transaction | typeof importItemTagEntityType;
}

export async function prepareImportItem(item: ImportItemToApprove, userId: string) {
	const [payment] = await queryRaw<{ required: boolean }>(
		`SELECT EXISTS(SELECT 1 FROM "BankSyncRecord" WHERE "userId"=$1 AND "reviewItemId"=$2 AND "state"='REVIEW' AND "snapshot"->>'operation'='PAYMENT') AS required`,
		[userId, item.id],
	);
	if (payment.required && (item.type !== "EXPENSE" || !item.paymentCreditCardId))
		throw new HttpException("Selecione o cartão deste pagamento de fatura antes de aprovar", 400);
	await validateItemAccounts(item, userId);
	if (item.storeName && item.type !== "EXPENSE")
		throw new HttpException("Loja só pode ser informada em saídas", 400);
	if (item.storeName) await resolveStore(userId, item.storeName);
	const tags = await getTagsByEntity(importItemTagEntityType, [item.id]);
	return normalizeTags(tags.get(item.id));
}

export async function persistImportItem(
	transaction: SqlExecutor,
	item: ImportItemToApprove,
	tags: string[],
	financialAccountId: string,
	userId: string,
) {
	await lockImportPayment(item);
	if (item.type === "YIELD") {
		const [saved] = await queryRaw<{ id: string }>(
			`INSERT INTO "FinancialAccountYield" ("id","financialAccountId","date","amount","assetCode","externalId","kind","origin","isExcluded","isHidden","time")
			 VALUES ($1,$2,$3,$4,$5,$6,'MANUAL','USER',false,$7,$8)
			 ON CONFLICT ("financialAccountId","assetCode","date") DO UPDATE SET "amount"=EXCLUDED."amount", "externalId"=EXCLUDED."externalId", "kind"='MANUAL', "origin"='USER', "isExcluded"=false, "isHidden"=EXCLUDED."isHidden", "time"=COALESCE("FinancialAccountYield"."time", EXCLUDED."time"), "updatedAt"=now()
			 RETURNING "id"`,
			[
				crypto.randomUUID(),
				item.destinationFinancialAccountId,
				item.date,
				String(item.amount),
				await financialAccountCurrency(item.destinationFinancialAccountId),
				item.externalId,
				item.isHidden,
				item.time,
			],
		);
		await settleExternalReview(item.id, "YIELD", saved.id);
		return null;
	}

	const money = await importedMoney(item);
	const importedTransaction = await transaction.queryFirst(
		transaction.db.sql.public.Transaction.insert([
			{
				...money,
				amount: numeric(item.amount),
				date: item.date.toISOString().slice(0, 10),
				description: item.description,
				destinationFinancialAccountId: item.destinationFinancialAccountId,
				isHidden: item.isHidden,
				originFinancialAccountId: item.originFinancialAccountId,
				paymentCreditCardId: item.paymentCreditCardId,
				storeName: item.storeName,
				time: item.time,
				type: item.type as TransactionType,
				userId,
			},
		])
			.returning("id")
			.build(),
	);
	if (!importedTransaction) throw new HttpException("Não foi possível salvar uma transação importada", 500);
	if (item.externalId)
		await transaction.executeStatement(
			transaction.db.sql.public.TransactionExternalReference.insert([
				{
					externalId: item.externalId,
					financialAccountId,
					transactionId: importedTransaction.id,
				},
			]).build(),
		);
	if (item.transferCounterpartExternalId)
		await transaction.executeStatement(
			transaction.db.sql.public.TransactionExternalReference.insert([
				{
					externalId: item.transferCounterpartExternalId,
					financialAccountId: item.destinationFinancialAccountId!,
					transactionId: importedTransaction.id,
				},
			]).build(),
		);
	if (tags.length) {
		await transaction.executeStatement(
			transaction.db.sql.public.TagAssignment.insert(
				tags.map(tag => ({
					entityId: importedTransaction.id,
					entityType: "TRANSACTION",
					tag,
					userId,
				})),
			).build(),
		);
	}
	await settleImportedCashback(importedTransaction.id, item.type, userId, true);
	return importedTransaction.id;
}

/** An imported purchase earns cashback like a manual one; an imported deposit may confirm the draft it pays. */
async function settleImportedCashback(
	transactionId: string,
	type: ImportItemType,
	userId: string,
	rematch: boolean,
) {
	if (type === "INCOME") await withRawTransaction(query => confirmCashbackFromImport(query, transactionId));
	else if (type === "EXPENSE")
		await withRawTransaction(query =>
			refreshCashback(query, userId, [{ rematch, source: { transactionId } }]),
		);
}

export async function persistReconciledImportItem(
	transaction: SqlExecutor,
	item: ImportItemToApprove,
	tags: string[],
	financialAccountId: string,
): Promise<ReconciledImportTarget> {
	await lockImportPayment(item);
	const values = {
		amount: numeric(item.amount),
		date: item.date.toISOString().slice(0, 10),
		description: item.description,
		destinationFinancialAccountId: item.destinationFinancialAccountId,
		isHidden: item.isHidden,
		originFinancialAccountId: item.originFinancialAccountId,
		paymentCreditCardId: item.paymentCreditCardId,
		storeName: item.storeName,
		time: item.time,
		type: item.type as TransactionType,
		updatedAt: new Date(),
	};
	if (item.reconciledTransactionId) {
		const previous = await transaction.queryFirst(
			transaction.db.sql.public.Transaction.select("date", "paymentCreditCardId", "storeName", "userId")
				.where((fields, functions) => functions.eq(fields.id, item.reconciledTransactionId!))
				.limit(1)
				.build(),
		);
		const money = await importedMoney(item);
		const separated = await releaseSeparatedHistory([item.reconciledTransactionId]);
		await transaction.executeStatement(
			transaction.db.sql.public.Transaction.update({
				...values,
				...money,
				// The statement names the account of a transfer another person registered.
				awaitingAccountSide: null,
			})
				.where((fields, functions) => functions.eq(fields.id, item.reconciledTransactionId!))
				.build(),
		);
		if (previous)
			await followPaymentTransaction(previous.userId, item.reconciledTransactionId, {
				accountId: values.originFinancialAccountId,
				amount: Number(item.amount),
				currency: money.bookingCurrency,
				date: values.date,
				moved: String(previous.date).slice(0, 10) !== values.date,
				...(values.time && { time: values.time }),
				type: values.type,
			});
		await restoreSeparatedHistory(separated);
		if (previous?.paymentCreditCardId && previous.paymentCreditCardId !== item.paymentCreditCardId)
			await recalculateStatementPayments(transaction, [previous.paymentCreditCardId]);
		if (previous)
			await settleImportedCashback(
				item.reconciledTransactionId,
				item.type,
				previous.userId,
				previous.storeName !== item.storeName,
			);
		if (item.externalId) {
			const reference = await queryFirst(
				db.sql.public.TransactionExternalReference.select("transactionId")
					.where((fields, functions) =>
						functions.and(
							functions.eq(fields.financialAccountId, financialAccountId),
							functions.eq(fields.externalId, item.externalId),
						),
					)
					.build(),
			);
			if (reference && reference.transactionId !== item.reconciledTransactionId)
				throw new HttpException("Identidade externa já vinculada a outra transação", 409);
			if (!reference)
				await transaction.executeStatement(
					transaction.db.sql.public.TransactionExternalReference.insert([
						{
							externalId: item.externalId,
							financialAccountId,
							transactionId: item.reconciledTransactionId,
						},
					]).build(),
				);
		}
		return {
			debtTarget: { transactionId: item.reconciledTransactionId },
			entityId: item.reconciledTransactionId,
			entityType: tagEntityType.transaction,
		};
	}
	if (!item.reconciledImportItemId) throw new HttpException("Registro conciliado sem destino", 400);
	await transaction.executeStatement(
		transaction.db.sql.public.TransactionImportItem.update({
			...values,
			...(item.externalId && { externalId: item.externalId }),
		})
			.where((fields, functions) => functions.eq(fields.id, item.reconciledImportItemId!))
			.build(),
	);
	return {
		debtTarget: { transactionImportItemId: item.reconciledImportItemId },
		entityId: item.reconciledImportItemId,
		entityType: importItemTagEntityType,
	};
}

export async function assertImportItemIsNotReconciliationTarget(itemId: string) {
	if ((await getReconciliationTargetIds([itemId])).size)
		throw new HttpException("Aprove primeiro o item conciliado que atualiza esta transação", 400);
}

export async function getReconciliationTargetIds(itemIds: string[]) {
	if (!itemIds.length) return new Set<string>();
	const reconciliations = await queryRows(
		db.sql.public.TransactionImportItem.select("reconciledImportItemId")
			.where((fields, functions) => functions.in(fields.reconciledImportItemId, itemIds))
			.build(),
	);
	return new Set(
		reconciliations.flatMap(item => (item.reconciledImportItemId ? [item.reconciledImportItemId] : [])),
	);
}

export async function removeImportItem(transaction: SqlExecutor, itemId: string) {
	const [target] = await queryRaw<{ localId: string | null; reviewId: string | null }>(
		`SELECT COALESCE(i."reconciledTransactionId", r."transactionId") AS "localId", i."reconciledImportItemId" AS "reviewId" FROM "TransactionImportItem" i JOIN "TransactionImport" b ON b."id"=i."transactionImportId" LEFT JOIN "TransactionExternalReference" r ON r."financialAccountId"=b."financialAccountId" AND r."externalId"=i."externalId" WHERE i."id"=$1`,
		[itemId],
	);
	if (target?.reviewId)
		await queryRaw(
			`UPDATE "BankSyncRecord" r SET "reviewItemId"=$2, "importId"=i."transactionImportId" FROM "TransactionImportItem" i WHERE r."reviewItemId"=$1 AND i."id"=$2`,
			[itemId, target.reviewId],
		);
	else
		await settleExternalReview(
			itemId,
			target?.localId ? "TRANSACTION" : undefined,
			target?.localId ?? undefined,
		);

	await transaction.executeStatement(
		transaction.db.sql.public.TagAssignment.delete()
			.where((fields, functions) =>
				functions.and(
					functions.eq(fields.entityType, importItemTagEntityType),
					functions.eq(fields.entityId, itemId),
				),
			)
			.build(),
	);
	await transaction.executeStatement(
		transaction.db.sql.public.TransactionImportItem.delete()
			.where((fields, functions) => functions.eq(fields.id, itemId))
			.build(),
	);
}

export async function finalizeImportWhenEmpty(transaction: SqlExecutor, importId: string) {
	const remainingItem = await transaction.queryFirst(
		transaction.db.sql.public.TransactionImportItem.select("id")
			.where((fields, functions) => functions.eq(fields.transactionImportId, importId))
			.limit(1)
			.build(),
	);
	if (remainingItem) return false;
	await transaction.executeStatement(
		transaction.db.sql.public.TransactionImport.update({ status: "APPROVED", updatedAt: new Date() })
			.where((fields, functions) => functions.eq(fields.id, importId))
			.build(),
	);
	return true;
}

async function lockImportPayment(item: ImportItemToApprove) {
	if (item.paymentCreditCardId)
		await queryRows(
			db.sql.public.CreditCard.select("id")
				.where((fields, ops) => ops.eq(fields.id, item.paymentCreditCardId))
				.forUpdate()
				.build(),
		);
	if (item.originFinancialAccountId)
		await queryRows(
			db.sql.public.FinancialAccount.select("id")
				.where((fields, ops) => ops.eq(fields.id, item.originFinancialAccountId))
				.forUpdate()
				.build(),
		);
}
