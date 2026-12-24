/**
 * TEMPORÁRIO: conserta o que a sincronização bancária gravou antes de seguir as regras da importação de arquivos.
 * Remover (arquivo e script `tmp:repair-bank-sync-imports`) depois de rodá-lo com --apply nos dados reais.
 */
import { removeBookPurchase } from "@zaimu/finance/credit-book";
import { cardEntryKind } from "@zaimu/finance/statement-parsing/entry-rules";
import { localSnapshot } from "~/modules/bank-sync/application/local-snapshot";
import { refreshAppliedSnapshotsForIds } from "~/modules/bank-sync/application/review-tracking";
import { settleCardReviews } from "~/modules/bank-sync/application/settle-card-reviews";
import { SYNC_NAMESPACES } from "~/modules/bank-sync/application/sync";
import { mutateCreditBook } from "~/modules/creditCards/application/normalized-credit-book";
import { enqueueAccountYieldRecalculation } from "~/modules/reference-rates/application/reference-rate-jobs";
import {
	getTransferSuggestionPair,
	type TransferSuggestionItem,
	transferSuggestionRejectionKey,
} from "~/modules/transaction-imports/domain/transfer-suggestions";
import type { CacheNamespace } from "~/shared/infra/cache/DistributedCache";
import { withShareRecipients } from "~/shared/infra/cache/worker-cache-commands";
import { withWorkerCacheWrite } from "~/shared/infra/cache/worker-cache-write";
import { closeDatabase, executeRaw, queryRaw, withRawTransaction } from "~/shared/infra/sql";

const help = `Conserta lançamentos antigos da sincronização bancária.

Uso: bun run tmp:repair-bank-sync-imports [--user-id ID] [--apply]

1. Pagamento de fatura que duplicou um já registrado: fica o registrado (ganha a conta do banco se não tinha).
2. Despesa e receita de mesmo valor, em contas diferentes do usuário, com até 60s entre si e sem outra
   combinação possível, viram uma transferência.
3. IOF, juros e multas gravados como compra à vista viram encargos da mesma fatura.
4. Revisões de cartão passam pelas regras atuais; o que não exige escolha é aprovado.

Ignora lançamentos com rateio, dívida, empréstimo, recorrência, reembolso ou conciliação pendente.
Sem --apply: simulação, cada passo é desfeito. Recusa NODE_ENV=production.`;

const args = process.argv.slice(2);
if (args.includes("--help")) {
	console.log(help);
	process.exit(0);
}
if (process.env.NODE_ENV === "production") throw new Error("Script exclusivo de desenvolvimento");
const apply = args.includes("--apply");
const flag = args.indexOf("--user-id");
const onlyUser = flag >= 0 ? args[flag + 1] : null;
if (flag >= 0 && !onlyUser) throw new Error("--user-id exige um id");
const scope = onlyUser ? [onlyUser] : [];
const scoped = (column: string) => (onlyUser ? `AND ${column}=$1` : "");

class DryRun extends Error {}
/** One repair, atomic; the simulation runs it for real and rolls it back. */
async function repair<Result>(
	userId: string,
	namespaces: CacheNamespace[],
	operation: () => Promise<Result>,
): Promise<Result | undefined> {
	const results: Result[] = [];
	const run = async () => {
		results.push(await operation());
		if (!apply) throw new DryRun();
	};
	try {
		if (apply) await withWorkerCacheWrite(await withShareRecipients([userId]), namespaces, run);
		else await withRawTransaction(run);
	} catch (error) {
		if (!(error instanceof DryRun)) {
			// One entry the database protects never stops the others; its transaction is already undone.
			console.log(`  FALHOU: ${(error as Error).message}`);
			process.exitCode = 1;
			return undefined;
		}
	}
	return results[0];
}

/** Separated financial history is read-only, together with the bank identities of its entries. */
const attached = (
	t: string,
) => `NOT EXISTS (SELECT 1 FROM "DetachedFinancialRecord" x WHERE x."entityId"=${t}."id"
 OR x."entityId" IN (SELECT e."id" FROM "TransactionExternalReference" e WHERE e."transactionId"=${t}."id"))`;
/** Entries something else depends on keep their shape: the user decides about those. */
const standalone = (t: string) => `${t}."recurrenceId" IS NULL
 AND ${attached(t)}
 AND NOT EXISTS (SELECT 1 FROM "DebtSplit" x WHERE x."transactionId"=${t}."id")
 AND NOT EXISTS (SELECT 1 FROM "DebtTransactionLink" x WHERE x."transactionId"=${t}."id")
 AND NOT EXISTS (SELECT 1 FROM "LoanPayment" x WHERE x."transactionId"=${t}."id")
 AND NOT EXISTS (SELECT 1 FROM "TransactionImportItem" x WHERE x."reconciledTransactionId"=${t}."id")`;
const bankSynced = (t: string) =>
	`EXISTS (SELECT 1 FROM "BankSyncRecord" r WHERE r."localId"=${t}."id" AND r."state"='APPLIED' AND r."localKind"='TRANSACTION')`;

/** Moves the bank identity of one entry to another and removes it. */
async function absorb(userId: string, keptId: string, removedId: string) {
	await executeRaw(
		`UPDATE "TransactionExternalReference" SET "transactionId"=$2 WHERE "transactionId"=$1`,
		[removedId, keptId],
	);
	await executeRaw(`UPDATE "BankSyncRecord" SET "localId"=$2 WHERE "localId"=$1 AND "userId"=$3`, [
		removedId,
		keptId,
		userId,
	]);
	await executeRaw(`DELETE FROM "TagAssignment" WHERE "entityType"='TRANSACTION' AND "entityId"=$1`, [
		removedId,
	]);
	await executeRaw(`DELETE FROM "Transaction" WHERE "id"=$1 AND "userId"=$2`, [removedId, userId]);
	await refreshAppliedSnapshotsForIds(userId, [keptId]);
}

async function invoicePayments() {
	const rows = await queryRaw<{
		account: string;
		amount: string;
		date: string;
		id: string;
		registered: string;
		userId: string;
	}>(
		`SELECT t."userId", t."id", p."id" AS "registered", t."originFinancialAccountId" AS "account", t."amount"::text AS "amount", t."date"::text AS "date"
		 FROM "Transaction" t JOIN "Transaction" p ON p."userId"=t."userId" AND p."id"<>t."id" AND p."paymentCreditCardId" IS NOT NULL AND p."amount"=t."amount" AND p."date"=t."date"
		 WHERE t."type"='EXPENSE' AND t."paymentCreditCardId" IS NULL AND ${bankSynced("t")} AND NOT ${bankSynced("p")}
		   AND ${attached("p")} AND ${standalone("t")} AND t."description" ~* '^(pagamento|pag(to)?\\.? +(de |da )?fatura|debito automatico)' ${scoped('t."userId"')}
		 ORDER BY t."date", t."id"`,
		scope,
	);
	// Two candidates on either side leave the choice to the user.
	const unique = rows.filter(
		row =>
			rows.filter(other => other.id === row.id).length === 1 &&
			rows.filter(other => other.registered === row.registered).length === 1,
	);
	for (const row of unique) {
		console.log(
			`  pagamento de fatura duplicado ${row.date} ${Number(row.amount)} (${row.userId.slice(0, 8)})`,
		);
		await repair(row.userId, SYNC_NAMESPACES, async () => {
			await executeRaw(
				`UPDATE "Transaction" SET "originFinancialAccountId"=COALESCE("originFinancialAccountId",$2), "updatedAt"=now() WHERE "id"=$1`,
				[row.registered, row.account],
			);
			await absorb(row.userId, row.registered, row.id);
			if (apply)
				await enqueueAccountYieldRecalculation(
					row.account,
					new Date(`${row.date}T12:00:00Z`),
					`repair-imports:${row.registered}`,
				);
		});
	}
	return unique.length;
}

async function transfers() {
	type Item = TransferSuggestionItem & { currency: string; userId: string };
	const items = await queryRaw<Record<string, unknown> & Item>(
		`SELECT t."userId", t."id", t."amount"::float8 AS "amount", t."date"::text AS "date", t."time"::text AS "time", t."type"::text AS "type",
		   COALESCE(t."bookingCurrency", t."currency") AS "currency", r."externalId", r."financialAccountId", 'IMPORT_ITEM' AS "source"
		 FROM "Transaction" t
		 JOIN LATERAL (SELECT x."externalId", x."financialAccountId" FROM "TransactionExternalReference" x WHERE x."transactionId"=t."id" ORDER BY x."externalId" LIMIT 1) r ON true
		 WHERE t."type" IN ('INCOME','EXPENSE') AND t."paymentCreditCardId" IS NULL AND t."time" IS NOT NULL AND ${bankSynced("t")} AND ${standalone("t")} ${scoped('t."userId"')}
		 ORDER BY t."date", t."id"`,
		scope,
	);
	const rejections = await queryRaw<{
		incomingExternalId: string;
		incomingFinancialAccountId: string;
		outgoingExternalId: string;
		outgoingFinancialAccountId: string;
	}>(`SELECT * FROM "TransactionImportTransferSuggestionRejection"`);
	const rejected = new Set(rejections.map(transferSuggestionRejectionKey));
	const dismissed = await queryRaw<{ pair: string }>(
		`SELECT "firstTransactionId" || ':' || "secondTransactionId" AS "pair" FROM "TransactionTransferSuggestionRejection"`,
	);
	const refused = new Set(dismissed.map(row => row.pair));
	const groups = Map.groupBy(items, item => `${item.userId}|${item.date}|${item.amount}|${item.currency}`);
	const pairs = [...groups.values()].flatMap(group => {
		const found = group.flatMap(outgoing =>
			group.flatMap(incoming => {
				const pair =
					outgoing.type === "EXPENSE" ? getTransferSuggestionPair(outgoing, incoming) : null;
				if (!pair) return [];
				const key = transferSuggestionRejectionKey({
					incomingExternalId: incoming.externalId!,
					incomingFinancialAccountId: incoming.financialAccountId,
					outgoingExternalId: outgoing.externalId!,
					outgoingFinancialAccountId: outgoing.financialAccountId,
				});
				return rejected.has(key) ||
					refused.has(`${outgoing.id}:${incoming.id}`) ||
					refused.has(`${incoming.id}:${outgoing.id}`)
					? []
					: [{ incoming, outgoing }];
			}),
		);
		return found.filter(
			pair =>
				found.filter(other => other.outgoing.id === pair.outgoing.id).length === 1 &&
				found.filter(other => other.incoming.id === pair.incoming.id).length === 1,
		);
	});
	for (const { incoming, outgoing } of pairs) {
		console.log(
			`  transferência ${outgoing.date} ${outgoing.amount} ${outgoing.time} (${outgoing.userId.slice(0, 8)})`,
		);
		await repair(outgoing.userId, SYNC_NAMESPACES, async () => {
			await executeRaw(
				`UPDATE "Transaction" SET "type"='TRANSFER', "originFinancialAccountId"=$2, "destinationFinancialAccountId"=$3, "description"=NULL, "storeName"=NULL, "updatedAt"=now() WHERE "id"=$1`,
				[outgoing.id, outgoing.financialAccountId, incoming.financialAccountId],
			);
			await executeRaw(
				`DELETE FROM "TagAssignment" WHERE "entityType"='TRANSACTION' AND "entityId"=$1`,
				[outgoing.id],
			);
			await absorb(outgoing.userId, outgoing.id, incoming.id);
		});
	}
	return pairs.length;
}

async function charges() {
	const rows = await queryRaw<{
		amount: string;
		cardId: string;
		description: string;
		id: string;
		userId: string;
	}>(
		`SELECT r."userId", p."id", p."creditCardId" AS "cardId", r."snapshot"->>'description' AS "description", r."snapshot"->>'amount' AS "amount"
		 FROM "BankSyncRecord" r JOIN "CreditPurchaseRecord" p ON p."id"=r."localId"
		 WHERE r."state"='APPLIED' AND r."localKind"='PURCHASE' ${scoped('r."userId"')} ORDER BY p."purchaseDate", p."id"`,
		scope,
	);
	let converted = 0;
	for (const row of rows) {
		if (cardEntryKind(row.description, Number(row.amount)) !== "CHARGE") continue;
		const namespaces: CacheNamespace[] = [...SYNC_NAMESPACES, `credit-cards:${row.cardId}:statements`];
		const done = await repair(row.userId, namespaces, async () => {
			const chargeId = await mutateCreditBook(row.userId, row.cardId, book => {
				const purchase = book.purchases.find(p => p.id === row.id);
				const [installment, ...more] = book.installments.filter(i => i.purchaseId === row.id);
				if (
					!purchase ||
					!installment ||
					more.length ||
					installment.settledByPurchaseId ||
					purchase.debtSplitRule ||
					book.refunds.some(refund => refund.purchaseId === row.id)
				)
					return null;
				const id = crypto.randomUUID();
				removeBookPurchase(book, row.id);
				book.charges.push({
					amountCents: purchase.totalAmountCents,
					chargeDate: purchase.purchaseDate,
					description: purchase.description,
					externalId: purchase.externalId,
					id,
					isSettled: installment.isSettled ?? false,
					settledByPurchaseId: null,
					statementId: installment.statementId,
					time: purchase.time,
				});
				return id;
			});
			if (!chargeId) return false;
			const snapshot = await localSnapshot("CHARGE", chargeId, row.userId);
			await executeRaw(
				`UPDATE "BankSyncRecord" SET "localKind"='CHARGE', "localId"=$2, "appliedSnapshot"=$3::jsonb WHERE "localId"=$1`,
				[row.id, chargeId, JSON.stringify(snapshot)],
			);
			return true;
		});
		console.log(
			`  ${done ? "encargo" : "ignorado"} ${row.description} ${Number(row.amount)} (${row.userId.slice(0, 8)})`,
		);
		if (done) converted++;
	}
	return converted;
}

/** What the rules did to a card, line by line, so the simulation can be checked before writing. */
const cardState = async (cardId: string) => ({
	installments: await queryRaw<{ description: string; id: string; number: number; statement: string }>(
		`SELECT i."id", p."description", i."number", to_char(s."statementDate",'YYYY-MM-DD') AS "statement" FROM "CreditInstallmentRecord" i JOIN "CreditPurchaseRecord" p ON p."id"=i."purchaseId" JOIN "CreditCardStatement" s ON s."id"=i."statementId" WHERE p."creditCardId"=$1`,
		[cardId],
	),
	items: await queryRaw<{ amount: string; date: string; description: string; id: string; number: string }>(
		`SELECT i."id", to_char(i."purchaseDate",'YYYY-MM-DD') AS "date", i."installmentAmount"::float8::text AS "amount", i."currentInstallment" || '/' || i."installments" AS "number", i."description" FROM "CreditCardImportItem" i JOIN "CreditCardImport" b ON b."id"=i."creditCardImportId" WHERE b."creditCardId"=$1 AND b."status"='PENDING' ORDER BY 2, 1`,
		[cardId],
	),
	refunds: await queryRaw<{ amount: string; description: string; id: string }>(
		`SELECT f."id", f."amount"::float8::text AS "amount", p."description" FROM "CreditRefundRecord" f JOIN "CreditPurchaseRecord" p ON p."id"=f."purchaseId" WHERE p."creditCardId"=$1`,
		[cardId],
	),
});

function describe(before: Awaited<ReturnType<typeof cardState>>, after: typeof before) {
	const left = new Map(after.items.map(item => [item.id, item]));
	for (const item of before.items) {
		const kept = left.get(item.id);
		if (!kept) console.log(`    sai ${item.date} ${item.amount} ${item.number} ${item.description}`);
		else if (kept.description !== item.description)
			console.log(`    agrupa ${kept.date} ${kept.description}`);
	}
	const known = new Set(before.refunds.map(refund => refund.id));
	for (const refund of after.refunds)
		if (!known.has(refund.id)) console.log(`    reembolso ${refund.amount} em ${refund.description}`);
	const statements = new Map(before.installments.map(row => [row.id, row.statement]));
	for (const row of after.installments) {
		const previous = statements.get(row.id);
		if (previous && previous !== row.statement)
			console.log(
				`    parcela ${row.number} de ${row.description}: fatura ${previous} -> ${row.statement}`,
			);
	}
}

async function reviews() {
	const cards = await queryRaw<{ cardId: string; userId: string }>(
		`SELECT DISTINCT "creditCardId" AS "cardId", "userId" FROM "CreditCardImport" WHERE "provider"='BANK_SYNC' AND "status"='PENDING' ${scoped('"userId"')} ORDER BY 2, 1`,
		scope,
	);
	let resolved = 0;
	for (const { cardId, userId } of cards) {
		const namespaces: CacheNamespace[] = [...SYNC_NAMESPACES, `credit-cards:${cardId}:statements`];
		try {
			const counts = await repair(userId, namespaces, async () => {
				const before = await cardState(cardId);
				const approved = await settleCardReviews(userId, cardId);
				return [before, approved, await cardState(cardId)] as const;
			});
			if (!counts) continue;
			const [before, approved, after] = counts;
			resolved += before.items.length - after.items.length;
			console.log(
				`  cartão ${cardId.slice(0, 8)} (${userId.slice(0, 8)}): ${before.items.length} pendentes, ${after.items.length} depois (${approved} aprovações)`,
			);
			describe(before, after);
		} catch (error) {
			console.log(`  cartão ${cardId.slice(0, 8)} FALHOU: ${(error as Error).message}`);
			process.exitCode = 1;
		}
	}
	return resolved;
}

console.log(apply ? "Aplicando" : "Simulação");
const summary = {
	encargos: await charges(),
	"itens de revisão resolvidos": await reviews(),
	"pagamentos duplicados": await invoicePayments(),
	transferências: await transfers(),
};
console.log(summary);
if (!apply) console.log("Rode com --apply para gravar.");
await closeDatabase();
process.exit(process.exitCode ?? 0);
