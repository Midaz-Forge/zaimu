/**
 * TEMPORÁRIO: associa às compras os IOFs gravados antes de a sincronização fazer isso sozinha.
 * Remover (arquivo e script `tmp:associate-existing-iof`) depois de rodá-lo com --apply nos dados reais.
 */
import {
	autoAssociateCardTaxFees,
	planCardTaxFees,
} from "~/modules/bank-sync/application/reconcile-card-taxes";
import { affectedUsers, SYNC_NAMESPACES } from "~/modules/bank-sync/application/sync";
import { withWorkerCacheWrite } from "~/shared/infra/cache/worker-cache-write";
import { closeDatabase, queryRaw } from "~/shared/infra/sql";

const help = `Associa como taxa os lançamentos com IOF no título já gravados nos cartões.

Uso: bun run tmp:associate-existing-iof [--apply]

Aplica a mesma regra da sincronização bancária: só pares sem ambiguidade são associados.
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

const cards = await queryRaw<{ id: string; userId: string }>(
	`SELECT c."id", a."userId" FROM "CreditCard" c JOIN "FinancialAccount" a ON a."id"=c."financialAccountId" ORDER BY c."id"`,
);
let planned = 0;
let linked = 0;
for (const card of cards) {
	const plan = await planCardTaxFees(card.userId, card.id);
	if (!plan.length) continue;
	planned += plan.length;
	for (const { charge, purchaseDescription } of plan)
		console.log(
			`  ${charge.date} ${(charge.amountCents / 100).toFixed(2)} "${charge.description}" -> "${purchaseDescription}"`,
		);
	if (apply)
		linked += await withWorkerCacheWrite(
			await affectedUsers(card.userId),
			[...SYNC_NAMESPACES, `credit-cards:${card.id}:statements`],
			() => autoAssociateCardTaxFees(card.userId, card.id),
		);
}
console.log(apply ? `Associados: ${linked} de ${planned}` : `Associaria (simulação): ${planned}`);
await closeDatabase();
process.exit(0);
