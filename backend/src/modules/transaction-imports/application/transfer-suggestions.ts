import { db, queryRaw, queryRows } from "~/shared/infra/sql";
import {
	getTransferSuggestions,
	type TransferSuggestion,
	type TransferSuggestionItem,
	transferSuggestionRejectionKey,
} from "../domain/transfer-suggestions";
import { toDateKey } from "./import-duplicates";

export interface TransferSuggestionRow {
	amount: string;
	createdAt: Date;
	date: Date;
	description: string | null;
	destinationFinancialAccountId: string | null;
	externalId: string;
	financialAccountId: string;
	id: string;
	isHidden: boolean;
	originFinancialAccountId: string | null;
	storeName: string | null;
	time: string | null;
	transactionImportId?: string;
	transferCounterpartExternalId?: string | null;
	type: string;
}

export const transferImportItemSelect = `SELECT i."id", i."amount", i."createdAt", i."date", i."description", i."destinationFinancialAccountId",
        i."externalId", b."financialAccountId", i."isHidden", i."originFinancialAccountId", i."storeName", i."time",
        i."transactionImportId", i."transferCounterpartExternalId", i."type"
 FROM "TransactionImportItem" i
 JOIN "TransactionImport" b ON b."id"=i."transactionImportId"
 WHERE b."userId"=$1 AND b."status"='PENDING' AND NOT i."isReconciled" AND i."externalId" IS NOT NULL`;

export const transferCandidate = <Candidate extends TransferSuggestionItem>(
	row: TransferSuggestionRow,
	source: "IMPORT_ITEM" | "TRANSACTION",
) =>
	({
		...row,
		amount: Number(row.amount),
		source,
		transactionImportId: row.transactionImportId ?? null,
	}) as unknown as Candidate;

/**
 * The transfers each item could be one side of: an opposite movement of another account of the user, pending or
 * already saved, that the user has not rejected. Statement review and bank sync read the same list.
 */
export async function findTransferSuggestions<Candidate extends TransferSuggestionItem>(
	userId: string,
	items: Candidate[],
) {
	const suggestions = new Map<string, TransferSuggestion<Candidate>[]>();
	if (!items.length) return suggestions;
	// A pair needs the same amount on the same day, so only those rows can be counterparts.
	const dates = [...new Set(items.map(item => toDateKey(item.date)))];
	const amounts = [...new Set(items.map(item => String(item.amount)))];
	const [pendingRows, transactionRows, rejections] = await Promise.all([
		queryRaw<Record<string, unknown> & TransferSuggestionRow>(
			`${transferImportItemSelect} AND i."date"=ANY($2::date[]) AND i."amount"=ANY($3::numeric[]) AND i."type" IN ('INCOME','EXPENSE')`,
			[userId, dates, amounts],
		),
		queryRaw<Record<string, unknown> & TransferSuggestionRow>(
			`SELECT t."id", t."amount", t."createdAt", t."date", t."description", t."destinationFinancialAccountId",
		        r."externalId", r."financialAccountId", t."isHidden", t."originFinancialAccountId", t."storeName", t."time", t."type"
		 FROM "TransactionExternalReference" r
		 JOIN "Transaction" t ON t."id"=r."transactionId"
		 JOIN "FinancialAccount" a ON a."id"=r."financialAccountId"
		 WHERE a."userId"=$1 AND t."type" IN ('INCOME','EXPENSE')
		   AND t."date"=ANY($2::date[]) AND t."amount"=ANY($3::numeric[])`,
			[userId, dates, amounts],
		),
		queryRows(
			db.sql.public.TransactionImportTransferSuggestionRejection.select(
				"incomingExternalId",
				"incomingFinancialAccountId",
				"outgoingExternalId",
				"outgoingFinancialAccountId",
			)
				.where((fields, functions) => functions.eq(fields.userId, userId))
				.build(),
		),
	]);
	const rejected = new Set(rejections.map(transferSuggestionRejectionKey));
	const candidates = [
		...transactionRows.map(row => transferCandidate<Candidate>(row, "TRANSACTION")),
		...pendingRows.map(row => transferCandidate<Candidate>(row, "IMPORT_ITEM")),
	];
	for (const item of items) suggestions.set(item.id, getTransferSuggestions(item, candidates, rejected));
	return suggestions;
}
