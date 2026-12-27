import { isInvoicePayment } from "@zaimu/finance/statement-parsing/invoice-payment";
import {
	isPotentialPurchaseRefinancing,
	matchesExistingCreditPurchase,
	matchesPlaceholderOriginal,
} from "~/modules/credit-card-imports/domain/credit-card-import-reconciliation";
import { queryRaw } from "~/shared/infra/sql";
import {
	bankDate,
	bankTime,
	compatibleTimes,
	exactMatch,
	type NormalizedRecord,
	recurrenceOccurrenceMatch,
} from "../domain/normalize";
import { installmentClaim, type RecordContext } from "./record-context";
export interface Binding extends Record<string, unknown> {
	id: string;
	connectionId: string;
	remoteAccountId: string;
	financialAccountId: string | null;
	creditCardId: string | null;
	paused: boolean;
	syncedThrough: Date | null;
}
export interface Candidate {
	id: string;
	source: "LOCAL" | "REVIEW";
	importId: string | null;
	exact: boolean;
	/** Safe to link without review: exact, or the single same-day, same-value entry of this account or card. */
	auto: boolean;
	/** Created by a recurrence and not yet confirmed by the bank: the bank values replace the generated ones. */
	recurrence: boolean;
	amount: number;
	/** A card purchase one day off the bank's: linking it replaces its date with the bank's. */
	dateShifted: boolean;
	raw: Record<string, unknown>;
}
/** The bank may book a card purchase a day apart from the local entry; the bank's date then wins. */
const CARD_DATE_TOLERANCE_DAYS = 1;
const NO_CONTEXT: RecordContext = { claimed: new Set(), twins: [] };
/** Some banks list one purchase on two bills: an installment is billed once, so the other bill's record is the same one. */
const repeatedOnAnotherBill = (remote: NormalizedRecord, boundBills: unknown) =>
	Boolean(remote.billId) &&
	Array.isArray(boundBills) &&
	boundBills.length > 0 &&
	boundBills.every(bill => bill && bill !== remote.billId);
export async function findCandidates(
	userId: string,
	binding: Binding,
	remote: NormalizedRecord,
	options: { context?: RecordContext; recordId?: string } = {},
): Promise<Candidate[]> {
	const card = Boolean(binding.creditCardId);
	const { claimed, twins } = options.context ?? NO_CONTEXT;
	// An entry already bound to an identical sibling of this fetch is another real transaction, never this one.
	const twinClaims =
		!card && twins.length
			? await queryRaw<{ localId: string | null; reviewItemId: string | null }>(
					`SELECT "localId", "reviewItemId" FROM "BankSyncRecord" WHERE "userId"=$1 AND "remoteAccountId"=$2 AND "identity"=ANY($3::text[]) AND "state" IN ('APPLIED','REVIEW')`,
					[userId, binding.remoteAccountId, twins],
				)
			: [];
	const taken = new Set([
		...claimed,
		...twinClaims.flatMap(claim =>
			[claim.localId, claim.reviewItemId].filter((id): id is string => !!id),
		),
	]);
	// An invoice is often paid from another account of the user: the statement review looks there too.
	const invoice = !card && remote.amount < 0 && isInvoicePayment(remote.description);
	const rows =
		remote.operation === "YIELD"
			? []
			: await queryRaw<Record<string, unknown>>(
					card && remote.operation === "CHARGE"
						? `SELECT ch.*, ch."chargeDate" AS "date", ch."amount" AS "installmentAmount", ch."amount" AS "totalAmount", 1 AS "installments", 1 AS "currentInstallment", true AS "hasImportedAmount", 'LOCAL' AS "source", NULL::text AS "importId" FROM "CreditStatementCharge" ch JOIN "CreditCardStatement" s ON s."id"=ch."statementId" JOIN "CreditCard" c ON c."id"=s."creditCardId" JOIN "FinancialAccount" a ON a."id"=c."financialAccountId" WHERE a."userId"=$1 AND c."id"=$2`
						: card
							? `SELECT p.*, 'LOCAL' AS "source", NULL::text AS "importId", e."amount" AS "installmentAmount", e."hasImportedAmount", e."number" AS "currentInstallment", p."totalAmount" AS "totalAmount", (SELECT count(*)::integer FROM "CreditInstallmentPlan" x WHERE x."purchaseId"=p."id") AS "installments", p."purchaseDate" AS "date",
   (SELECT count(*)::integer FROM "BankSyncRecord" k WHERE k."localId"=p."id" AND k."state"='APPLIED' AND k."id"<>$4 AND (k."snapshot"->>'installmentNumber')::integer=$3) AS "boundRecords",
   (SELECT json_agg(k."snapshot"->>'billId') FROM "BankSyncRecord" k WHERE k."localId"=p."id" AND k."state"='APPLIED' AND k."id"<>$4 AND (k."snapshot"->>'installmentNumber')::integer=$3) AS "boundBills"
   FROM "CreditPurchaseRecord" p LEFT JOIN "CreditInstallmentPlan" e ON e."purchaseId"=p."id" AND e."number"=$3
   WHERE p."userId"=$1 AND p."creditCardId"=$2
`
							: `SELECT t.*, 'LOCAL' AS "source", NULL::text AS "importId",
   EXISTS (SELECT 1 FROM "TransactionExternalReference" x WHERE x."transactionId"=t."id" AND x."externalId" LIKE 'banksync:%') AS "bankSynced",
   (SELECT count(*)::integer FROM "BankSyncRecord" k WHERE k."localId"=t."id" AND k."state"='APPLIED' AND k."id"<>$3 AND k."remoteAccountId"=$4) AS "boundRecords",
   (t."recurrenceId" IS NOT NULL OR EXISTS (SELECT 1 FROM "RecurrenceOccurrence" o WHERE o."transactionId"=t."id")
    OR EXISTS (SELECT 1 FROM "RecurrenceOccurrence" o JOIN "Recurrence" r ON r."id"=o."recurrenceId" WHERE r."userId"=t."userId" AND r."movement"='INCOME' AND o."transactionId" IS NULL AND o."date"=t."date" AND r."name"=t."description")) AS "fromRecurrence"
   FROM "Transaction" t WHERE t."userId"=$1 AND (t."originFinancialAccountId"=$2 OR t."destinationFinancialAccountId"=$2${invoice ? ' OR t."paymentCreditCardId" IS NOT NULL' : ""})`,
					card
						? remote.operation === "CHARGE"
							? [userId, binding.creditCardId]
							: [userId, binding.creditCardId, remote.installmentNumber, options.recordId ?? ""]
						: [
								userId,
								binding.financialAccountId,
								options.recordId ?? "",
								binding.remoteAccountId,
							],
				);
	const pending = await queryRaw<Record<string, unknown>>(
		card
			? `SELECT i.*, i."purchaseDate" AS "date", 'REVIEW' AS "source", b."id" AS "importId" FROM "CreditCardImportItem" i JOIN "CreditCardImport" b ON b."id"=i."creditCardImportId" WHERE b."userId"=$1 AND b."creditCardId"=$2 AND b."status"='PENDING' AND NOT EXISTS (SELECT 1 FROM "BankSyncRecord" x WHERE x."reviewItemId"=i."id" AND x."id"<>$3)`
			: `SELECT i.*, 'REVIEW' AS "source", b."id" AS "importId" FROM "TransactionImportItem" i JOIN "TransactionImport" b ON b."id"=i."transactionImportId" WHERE b."userId"=$1 AND b."financialAccountId"=$2 AND b."status"='PENDING' AND NOT i."isReconciled" AND NOT EXISTS (SELECT 1 FROM "BankSyncRecord" x WHERE x."reviewItemId"=i."id" AND x."id"<>$3)`,
		[userId, card ? binding.creditCardId : binding.financialAccountId, options.recordId ?? ""],
	);
	const candidates: Candidate[] = [];
	for (const raw of [...rows, ...pending]) {
		const claim =
			card && raw.source === "LOCAL" && remote.operation !== "CHARGE"
				? installmentClaim(String(raw.id), remote.installmentNumber)
				: String(raw.id);
		if (taken.has(claim) && !(card && repeatedOnAnotherBill(remote, raw.boundBills))) continue;
		// One bank transaction is one entry. Another record of the same remote account already holds it, so this one
		// is a different transaction (a transfer is still seen once from each of its two accounts, and a reconnection
		// brings a new remote account that may adopt the entries of the old one).
		if (!card && raw.source === "LOCAL" && Number(raw.boundRecords) > 0) continue;
		// Another installment of the plan waiting in a review is not this installment: it never holds the record back.
		if (
			card &&
			raw.source === "REVIEW" &&
			!raw.isStatementCharge &&
			remote.operation !== "CHARGE" &&
			Number(raw.currentInstallment) !== remote.installmentNumber
		)
			continue;
		if (!card && (raw.type === "YIELD") !== (remote.operation === "YIELD")) continue;
		if (
			card &&
			raw.source === "REVIEW" &&
			Boolean(raw.isStatementCharge) !== (remote.operation === "CHARGE")
		)
			continue;
		const date = bankDate(raw.date instanceof Date ? raw.date.toISOString() : String(raw.date));
		// A transfer is an outflow on its origin account and an inflow on its destination, so the side is the sign.
		const transfer = !card && raw.type === "TRANSFER" && !raw.paymentCreditCardId;
		const outflow =
			raw.type === "EXPENSE" ||
			(transfer && raw.originFinancialAccountId === binding.financialAccountId);
		const amount = card ? Number(raw.installmentAmount) : (outflow ? -1 : 1) * Number(raw.amount);
		const candidate: NormalizedRecord = {
			...remote,
			amount,
			currency: String(raw.bookingCurrency ?? raw.currency ?? remote.currency),
			date,
			description: String(raw.description ?? ""),
			installmentNumber: card ? Number(raw.currentInstallment ?? remote.installmentNumber) : 1,
			installments: card ? Number(raw.installments) : 1,
			time: bankTime(raw.time ? String(raw.time).slice(0, 8) : undefined),
		};
		const exact =
			exactMatch(remote, candidate) &&
			(!card || remote.totalAmount === Number(raw.totalAmount)) &&
			(card || raw.type !== "TRANSFER") &&
			(card ||
				(remote.operation === "PAYMENT"
					? Boolean(raw.paymentCreditCardId)
					: !raw.paymentCreditCardId));
		const suggested = card
			? matchesExistingCreditPurchase(
					{
						description: remote.description,
						installmentAmount: remote.amount,
						installments: remote.installments,
						purchaseDate: remote.date,
						storeName: null,
						totalAmount: remote.totalAmount ?? 0,
					},
					{
						description: candidate.description,
						existingInstallments: candidate.installmentNumber,
						installmentAmount: Number(raw.installmentAmount),
						installments: candidate.installments,
						purchaseDate: date,
						storeName: null,
						totalAmount: Number(raw.totalAmount),
					},
					CARD_DATE_TOLERANCE_DAYS,
				)
			: date === remote.date &&
				Math.abs(amount) === Math.abs(remote.amount) &&
				// Purchases hours apart are different purchases, not an approximation to review.
				compatibleTimes(remote.time, candidate.time, 2 * 3600);
		const plain = !card && (raw.type === "EXPENSE" || raw.type === "INCOME") && !raw.paymentCreditCardId;
		// The same value, date and side on this account is the same movement, even when the entry is a transfer.
		const sameShape =
			(plain || transfer) &&
			remote.operation === "TRANSACTION" &&
			date === remote.date &&
			amount === remote.amount &&
			compatibleTimes(remote.time, candidate.time);
		// The invoice payment the user already registered, whichever account it left from.
		const paidInvoice =
			invoice &&
			Boolean(raw.paymentCreditCardId) &&
			date === remote.date &&
			amount === remote.amount &&
			compatibleTimes(remote.time, candidate.time);
		// A changed plan or a real purchase replacing a placeholder is never automatic, but must not be duplicated.
		const shape = {
			description: remote.description,
			installmentAmount: remote.amount,
			installments: remote.installments,
			purchaseDate: remote.date,
			storeName: remote.storeName,
			totalAmount: remote.totalAmount ?? 0,
		};
		const local = {
			description: candidate.description,
			existingInstallments: 0,
			installmentAmount: Number(raw.installmentAmount),
			installments: candidate.installments,
			purchaseDate: date,
			storeName: (raw.storeName as string | null) ?? null,
			totalAmount: Number(raw.totalAmount),
		};
		const replaced =
			card &&
			raw.source === "LOCAL" &&
			remote.operation === "PURCHASE" &&
			(isPotentialPurchaseRefinancing(shape, local) || matchesPlaceholderOriginal(shape, local));
		const recurrence =
			plain &&
			remote.operation === "TRANSACTION" &&
			raw.source === "LOCAL" &&
			raw.fromRecurrence === true &&
			raw.bankSynced !== true &&
			recurrenceOccurrenceMatch(remote, { amount, date, description: candidate.description });
		// A card purchase of the same day, plan and value that no other bank record holds is the same purchase,
		// whatever the bank calls it; the caller only links it when it is the single candidate.
		const sameCardPurchase =
			card &&
			suggested &&
			raw.source === "LOCAL" &&
			remote.operation !== "CHARGE" &&
			Number(raw.boundRecords) === 0;
		const dateShifted = card && !exact && suggested && date !== remote.date;
		if (exact || suggested || recurrence || paidInvoice || replaced)
			candidates.push({
				amount,
				// A shifted date is rewritten from the bank's calendar, which an incomplete record cannot provide.
				auto:
					(exact || sameShape || recurrence || sameCardPurchase || paidInvoice) &&
					!(dateShifted && remote.incomplete.length),
				dateShifted,
				exact,
				id: String(raw.id),
				importId: raw.importId ? String(raw.importId) : null,
				raw,
				recurrence: recurrence && !exact && !sameShape,
				source: raw.source as Candidate["source"],
			});
	}
	// A pending import already matched to one of these purchases is that purchase again, not a second option.
	const localIds = new Set(candidates.filter(c => c.source === "LOCAL").map(c => c.id));
	const distinct = candidates.filter(
		c => c.source !== "REVIEW" || !localIds.has(String(c.raw.reconciledCreditPurchaseId)),
	);
	// Money that came in and left again at once leaves two entries of the same value: once an entry of the record's own
	// side matches it, the opposite one is the other movement, not a second option.
	if (!card && distinct.some(candidate => candidate.auto))
		return distinct.filter(candidate => Math.sign(candidate.amount) === Math.sign(remote.amount));
	// A same-day purchase is the right one: the day-apart ones are only candidates while none is on the same day.
	return card && distinct.some(candidate => !candidate.dateShifted)
		? distinct.filter(candidate => !candidate.dateShifted)
		: distinct;
}
