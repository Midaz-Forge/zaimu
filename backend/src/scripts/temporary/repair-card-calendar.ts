import { ensureBookStatement } from "@zaimu/finance/credit-book";
/**
 * TEMPORÁRIO: remover depois de rodar no cartão afetado.
 *
 * Corrige um cartão cadastrado com dias provisórios e depois alterado: descarta a transição de calendário,
 * reposiciona as parcelas das faturas a partir de <desde> e os itens em revisão sem fatura do banco.
 *
 *   bun run tmp:repair-card-calendar <cardId> <desde AAAA-MM-DD> [--apply]
 */
import type { CardCalendar } from "@zaimu/finance/credit-card";
import { installmentOccurrenceDate, purchaseStatementDates } from "@zaimu/finance/credit-purchase";
import { loadCardCalendar } from "~/modules/bank-sync/application/card-calendar";
import { refreshUntouchedReview } from "~/modules/bank-sync/application/review-snapshot";
import { SYNC_NAMESPACES } from "~/modules/bank-sync/application/sync";
import type { NormalizedRecord } from "~/modules/bank-sync/domain/normalize";
import { mutateCreditBook } from "~/modules/creditCards/application/normalized-credit-book";
import { withShareRecipients } from "~/shared/infra/cache/worker-cache-commands";
import { withWorkerCacheWrite } from "~/shared/infra/cache/worker-cache-write";
import { executeRaw, queryRaw } from "~/shared/infra/sql";

if (process.env.NODE_ENV === "production") throw new Error("Não executar em produção");
const [cardId, since, flag] = process.argv.slice(2);
if (!cardId || !since) throw new Error("Uso: repair-card-calendar <cardId> <desde> [--apply]");
const apply = flag === "--apply";

const [owner] = await queryRaw<{ userId: string }>(
	`SELECT a."userId" FROM "CreditCard" c JOIN "FinancialAccount" a ON a."id"=c."financialAccountId" WHERE c."id"=$1`,
	[cardId],
);
const stored = await loadCardCalendar(cardId);
if (!owner || !stored) throw new Error("Cartão não encontrado");
const card: CardCalendar = { ...stored, calendarHistory: null };
const datesFor = (purchaseDate: string, number: number) =>
	purchaseStatementDates(card, installmentOccurrenceDate(purchaseDate, number));

const reviews = await queryRaw<{
	appliedSnapshot: Record<string, unknown>;
	id: string;
	reviewItemId: string;
	snapshot: NormalizedRecord;
}>(
	`SELECT r."id", r."reviewItemId", r."appliedSnapshot", r."snapshot" FROM "BankSyncRecord" r JOIN "CreditCardImportItem" i ON i."id"=r."reviewItemId" JOIN "CreditCardImport" b ON b."id"=i."creditCardImportId" WHERE b."creditCardId"=$1 AND b."status"='PENDING' AND b."provider"='BANK_SYNC' AND r."snapshot"->>'billId' IS NULL AND r."snapshot"->>'operation'='PURCHASE'`,
	[cardId],
);
const redated = reviews.flatMap(record => {
	const dates = datesFor(record.snapshot.date, record.snapshot.installmentNumber);
	return dates.statementDate === record.snapshot.statementDate && dates.dueDate === record.snapshot.dueDate
		? []
		: [{ ...record, remote: { ...record.snapshot, ...dates } }];
});

async function repair() {
	await mutateCreditBook(owner!.userId, cardId!, book => {
		book.card.calendarHistory = null;
		const closings = new Map(book.statements.map(s => [s.id, s.statementDate]));
		for (const purchase of book.purchases) {
			const plan = purchase.installmentStatementDates ?? [];
			purchase.installmentStatementDates = purchase.installmentAmountsCents.map((_, index) => {
				const saved = plan[index] ?? null;
				const concrete = book.installments.find(
					i => i.purchaseId === purchase.id && i.number === index + 1,
				);
				const current = (concrete && closings.get(concrete.statementId)) ?? saved?.statementDate;
				if (current && current < since!) return saved;
				const dates = datesFor(purchase.purchaseDate, index + 1);
				if (current !== dates.statementDate)
					console.log(
						`${purchase.description} #${index + 1}: ${current ?? "-"} -> ${dates.statementDate}`,
					);
				if (concrete)
					concrete.statementId = ensureBookStatement(book, concrete.occurrenceDate, dates).id;
				return dates;
			});
		}
		if (!apply) throw new RangeError("DRY_RUN");
	});
	await executeRaw(`UPDATE "CreditCard" SET "calendarHistory"=NULL WHERE "id"=$1`, [cardId]);
	for (const record of redated) {
		await executeRaw(`UPDATE "BankSyncRecord" SET "snapshot"=$2::jsonb WHERE "id"=$1`, [
			record.id,
			JSON.stringify(record.remote),
		]);
		await refreshUntouchedReview(record, record.remote);
	}
}

for (const { snapshot, remote } of redated)
	console.log(`revisão ${remote.description}: ${snapshot.statementDate} -> ${remote.statementDate}`);
try {
	if (apply) await withWorkerCacheWrite(await withShareRecipients([owner.userId]), SYNC_NAMESPACES, repair);
	else await repair();
	console.log("Aplicado.");
} catch (error) {
	if (apply || !(error instanceof Error) || error.message !== "DRY_RUN") throw error;
	console.log("Simulação: nada foi gravado. Use --apply.");
}
process.exit(0);
