import { withImportedAnticipation } from "@zaimu/finance/imported-anticipation";
import { anticipatedInstallmentGroups } from "@zaimu/finance/statement-parsing/anticipated-installments";
import { queryRaw } from "~/shared/infra/sql";

interface PendingInstallment extends Record<string, unknown> {
	amount: string;
	billed: boolean;
	currentInstallment: number;
	description: string;
	id: string;
	installmentAmount: number;
	installments: number;
	purchaseDate: string;
	storeName: string | null;
	time: string | null;
	totalAmount: string;
}

const merchant = (value: string) =>
	value
		.normalize("NFD")
		.replace(/[\u0300-\u036f]/gu, "")
		.replace(/[^a-z\d]/giu, "")
		.toLowerCase();

/**
 * A credit of that same merchant, on or after the purchase, that is exactly the installments waiting or, within
 * R$ 1.00, the whole purchase they end. Any other value says nothing about installments the bank has not billed.
 */
const covers = (
	credit: { amount: string; date: string; description: string; storeName: string | null },
	part: PendingInstallment,
	totalCents: number,
) =>
	(Math.round(Number(credit.amount) * 100) === totalCents ||
		Math.abs(Math.round(Number(credit.amount) * 100) - Math.round(Number(part.totalAmount) * 100)) <=
			100) &&
	Math.round(Number(credit.amount) * 100) >= totalCents &&
	credit.date >= part.purchaseDate &&
	(merchant(credit.description) === merchant(part.description) ||
		Boolean(
			credit.storeName && part.storeName && merchant(credit.storeName) === merchant(part.storeName),
		));

/**
 * Turns installments of one purchase waiting apart in a batch into one anticipation item, as the statement readers
 * do for the lines of a file. Bank sync delivers them one record at a time, so their records follow the kept item.
 * A record without a bill proves nothing: the bank lists future installments before billing them, so those only
 * group when a refund in the same batch is large enough to cover them. The caller holds the batch lock.
 */
export async function groupAnticipatedItems(importId: string) {
	const rows = await queryRaw<PendingInstallment>(
		`SELECT i."id", i."description", i."storeName", i."time"::text AS "time", i."totalAmount"::text AS "totalAmount", i."installments", i."currentInstallment", to_char(i."purchaseDate",'YYYY-MM-DD') AS "purchaseDate",
		   i."installmentAmount"::text AS "amount",
		   NOT EXISTS (SELECT 1 FROM "BankSyncRecord" r WHERE r."reviewItemId"=i."id" AND r."snapshot"->>'billId' IS NULL) AS "billed"
		 FROM "CreditCardImportItem" i
		 WHERE i."creditCardImportId"=$1 AND i."installments">1 AND i."installmentAmount">0 AND NOT i."isStatementCharge"
		   AND i."description" NOT LIKE '%[[anticipated:%' AND i."reconciledCreditPurchaseId" IS NULL
		   AND COALESCE(jsonb_array_length(to_jsonb(i."editedFields")),0)=0
		   AND NOT EXISTS (SELECT 1 FROM "DebtSplit" d WHERE d."creditCardImportItemId"=i."id")
		 ORDER BY i."currentInstallment", i."id"`,
		[importId],
	);
	const lines = rows.map(row => ({ ...row, installmentAmount: Number(row.amount) }));
	// The bank times each purchase, so two purchases of the same merchant and plan never share a group.
	const groups = anticipatedInstallmentGroups(
		lines.map(line => ({ ...line, purchaseDate: `${line.purchaseDate} ${line.time ?? ""}` })),
	);
	if (!groups.length) return;
	const credits = await queryRaw<{
		amount: string;
		date: string;
		description: string;
		storeName: string | null;
	}>(
		`SELECT (-"installmentAmount")::text AS "amount", to_char("purchaseDate",'YYYY-MM-DD') AS "date", "description", "storeName"
		 FROM "CreditCardImportItem" WHERE "creditCardImportId"=$1 AND "installmentAmount"<0`,
		[importId],
	);
	for (const indexes of groups) {
		let parts = indexes
			.map(index => lines[index]!)
			.toSorted((a, b) => a.currentInstallment - b.currentInstallment);
		const total = parts.reduce((sum, part) => sum + Math.round(part.installmentAmount * 100), 0);
		if (parts.some(part => !part.billed) && !credits.some(credit => covers(credit, parts[0]!, total)))
			continue;
		const all = parts;
		// A complete plan keeps its first installment apart as the original purchase, as a statement file does.
		if (parts.length === parts[0]!.installments) parts = parts.slice(1);
		const [keeper, ...merged] = parts;
		if (!keeper || !merged.length) continue;
		const ids = merged.map(part => part.id);
		await queryRaw(`UPDATE "BankSyncRecord" SET "reviewItemId"=$2 WHERE "reviewItemId"=ANY($1::text[])`, [
			ids,
			keeper.id,
		]);
		await queryRaw(
			`DELETE FROM "TagAssignment" WHERE "entityType"='CREDIT_CARD_IMPORT_ITEM' AND "entityId"=ANY($1::text[])`,
			[ids],
		);
		await queryRaw(`DELETE FROM "CreditCardImportItem" WHERE "id"=ANY($1::text[])`, [ids]);
		await queryRaw(`UPDATE "CreditCardImportItem" SET "description"=$2 WHERE "id"=$1`, [
			keeper.id,
			withImportedAnticipation(
				keeper.description,
				all.map(part => ({
					amountCents: Math.round(part.installmentAmount * 100),
					number: part.currentInstallment,
				})),
			),
		]);
	}
}
