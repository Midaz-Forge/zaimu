/**
 * TEMPORÁRIO: tira o prefixo "Empréstimo" das dívidas de crédito da loja gravadas antes da correção.
 * Remover (arquivo e script `tmp:rename-store-credit-debts`) depois de rodá-lo com --apply nos dados reais.
 */
import { affectedUsers } from "~/modules/bank-sync/application/sync";
import { loanDebtName, type LoanDebtNameSource } from "~/modules/loans/application/loan-debt-name";
import { withWorkerCacheWrite } from "~/shared/infra/cache/worker-cache-write";
import { closeDatabase, queryRaw } from "~/shared/infra/sql";

const help = `Renomeia as dívidas gerenciadas de compras em crédito da loja, sem o prefixo "Empréstimo".

Uso: bun run tmp:rename-store-credit-debts [--apply]

Recusa rodar com NODE_ENV=production. Usa DATABASE_URL do ambiente configurado.

Sem --apply: simulação, nada é gravado.`;

const args = process.argv.slice(2);
if (args.includes("--help")) {
	console.log(help);
	process.exit(0);
}
if (process.env.NODE_ENV === "production") throw new Error("Script exclusivo de desenvolvimento");
for (const arg of args) if (arg !== "--apply") throw new Error(`Opção desconhecida: ${arg}`);
const apply = args.includes("--apply");

interface StoreCreditDebt extends LoanDebtNameSource, Record<string, unknown> {
	current: string | null;
	eventId: string;
	userId: string;
}

const debts = await queryRaw<StoreCreditDebt>(
	`SELECT e."id" AS "eventId",e."description" AS "current",l."userId",l."description",l."lender",l."storeName"
 FROM "Loan" l JOIN "DebtEvent" e ON e."id"=l."debtEventId" WHERE NULLIF(btrim(l."storeName"),'') IS NOT NULL ORDER BY e."id"`,
);
const byUser = new Map<string, { id: string; name: string }[]>();
let planned = 0;
for (const debt of debts) {
	const name = loanDebtName(debt);
	if (debt.current === name) continue;
	planned += 1;
	console.log(`  "${debt.current}" -> "${name}"`);
	byUser.set(debt.userId, [...(byUser.get(debt.userId) ?? []), { id: debt.eventId, name }]);
}
if (apply)
	for (const [userId, renames] of byUser)
		await withWorkerCacheWrite(await affectedUsers(userId), ["debts:events", "debts:overview"], () =>
			queryRaw(
				`UPDATE "DebtEvent" e SET "description"=r."name","updatedAt"=now()
 FROM unnest($1::text[],$2::text[]) r("id","name") WHERE e."id"=r."id"`,
				[renames.map(rename => rename.id), renames.map(rename => rename.name)],
			),
		);
console.log(apply ? `Renomeadas: ${planned}` : `Renomearia (simulação): ${planned}`);
await closeDatabase();
process.exit(0);
