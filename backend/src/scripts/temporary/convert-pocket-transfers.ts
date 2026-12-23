/**
 * TEMPORÁRIO: ferramenta de uso pessoal enquanto os lançamentos de caixinha antigos são corrigidos.
 * Remover (arquivo e script `tmp:convert-pocket-transfers`) depois de rodá-lo com --apply nos dados reais.
 */
import { findPocketTransfer } from "~/modules/bank-sync/application/pocket-transfer";
import { refreshAppliedSnapshotsForIds } from "~/modules/bank-sync/application/review-tracking";
import { closeDatabase, queryRaw, withRawTransaction } from "~/shared/infra/sql";

const help = `Converte em transferência os lançamentos antigos "Dinheiro reservado X" / "Dinheiro retirado X".

Uso: bun run tmp:convert-pocket-transfers [--user-id ID] [--apply]

Aplica a mesma regra da sincronização bancária (poupança de mesmo nome na instituição da conta; criada se não existir)
a despesas e receitas já gravadas. O lançamento vira transferência entre a conta e a poupança, sem descrição, loja
nem tags, e o vínculo com o registro do banco é mantido. Ignora lançamentos com rateio de dívida, recorrência ou cartão.
Recusa rodar com NODE_ENV=production. Usa DATABASE_URL do ambiente configurado.

Sem --apply: simulação, nada é gravado (nem poupanças).`;

const args = process.argv.slice(2);
if (args.includes("--help")) {
	console.log(help);
	process.exit(0);
}
if (process.env.NODE_ENV === "production") throw new Error("Script exclusivo de desenvolvimento");
const apply = args.includes("--apply");
const flag = args.indexOf("--user-id");
const userId = flag >= 0 ? args[flag + 1] : null;
if (flag >= 0 && !userId) throw new Error("--user-id exige um id");
for (const arg of args.filter((a, i) => a !== "--apply" && a !== "--user-id" && i !== flag + 1))
	throw new Error(`Opção desconhecida: ${arg}`);

interface Row extends Record<string, unknown> {
	amount: string;
	currency: string;
	date: Date;
	description: string;
	destinationFinancialAccountId: string | null;
	id: string;
	originFinancialAccountId: string | null;
	type: "EXPENSE" | "INCOME";
	userId: string;
}

const rows = await queryRaw<Row>(
	`SELECT t."id", t."userId", t."type"::text AS "type", t."amount", t."date", t."description",
	        COALESCE(t."bookingCurrency", t."currency") AS "currency", t."originFinancialAccountId", t."destinationFinancialAccountId"
	 FROM "Transaction" t
	 WHERE t."type" IN ('EXPENSE','INCOME') AND t."recurrenceId" IS NULL AND t."paymentCreditCardId" IS NULL
	   AND (t."description" ILIKE 'Dinheiro reservado %' OR t."description" ILIKE 'Dinheiro retirado %')
	   AND NOT EXISTS (SELECT 1 FROM "DebtSplit" d WHERE d."transactionId"=t."id")
	   ${userId ? `AND t."userId"=$1` : ""}
	 ORDER BY t."userId", t."date", t."id"`,
	userId ? [userId] : [],
);

class DryRun extends Error {}
let converted = 0;
let skipped = 0;
const touched = new Map<string, string[]>();
for (const row of rows) {
	const accountId =
		row.type === "EXPENSE" ? row.originFinancialAccountId : row.destinationFinancialAccountId;
	await withRawTransaction(async () => {
		const amount = Number(row.amount) * (row.type === "EXPENSE" ? -1 : 1);
		const transfer = accountId
			? await findPocketTransfer(
					row.userId,
					{ creditCardId: null, financialAccountId: accountId },
					{
						amount,
						currency: row.currency,
						description: row.description,
						operation: "TRANSACTION",
					},
				)
			: null;
		const day = row.date.toISOString().slice(0, 10);
		if (!transfer) {
			skipped++;
			console.log(`  ignorado ${day} ${row.type} ${row.amount} "${row.description}"`);
			throw new DryRun();
		}
		console.log(`  converte ${day} ${row.type} ${row.amount} "${row.description}"`);
		converted++;
		// The simulation still creates missing pockets to resolve the transfer, so it rolls everything back.
		if (!apply) throw new DryRun();
		await queryRaw(
			`UPDATE "Transaction" SET "type"='TRANSFER', "originFinancialAccountId"=$2, "destinationFinancialAccountId"=$3, "description"=NULL, "storeName"=NULL, "updatedAt"=now() WHERE "id"=$1`,
			[row.id, transfer.originFinancialAccountId, transfer.destinationFinancialAccountId],
		);
		await queryRaw(`DELETE FROM "TagAssignment" WHERE "entityType"='TRANSACTION' AND "entityId"=$1`, [
			row.id,
		]);
		touched.set(row.userId, [...(touched.get(row.userId) ?? []), row.id]);
	}).catch(error => {
		if (!(error instanceof DryRun)) throw error;
	});
}
// Applied bank records must see the transfer as their own state, or the next sync would send it to review.
for (const [user, ids] of touched) await withRawTransaction(() => refreshAppliedSnapshotsForIds(user, ids));
console.log(
	`${apply ? "Convertidos" : "Convertiam (simulação)"}: ${converted}; ignorados: ${skipped}; candidatos: ${rows.length}`,
);
if (!apply && rows.length) console.log("Rode com --apply para gravar.");
await closeDatabase();
