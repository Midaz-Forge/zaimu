/**
 * TEMPORÁRIO: renomeia as taxas já conciliadas nas compras para o nome definido na regra de imposto do cartão.
 * Remover (arquivo e script `tmp:rename-card-tax-fees`) depois de rodá-lo com --apply nos dados reais.
 */
import { affectedUsers, SYNC_NAMESPACES } from "~/modules/bank-sync/application/sync";
import { matchesCardTaxDescription } from "~/modules/bank-sync/domain/card-tax-match";
import { mutateCreditBook, readCreditBook } from "~/modules/creditCards/application/normalized-credit-book";
import { getCardTaxRuleForCard } from "~/modules/taxes/card-tax-rules";
import { withWorkerCacheWrite } from "~/shared/infra/cache/worker-cache-write";
import { closeDatabase, queryRaw } from "~/shared/infra/sql";

const help = `Renomeia as taxas já conciliadas nas compras para o nome definido na regra de imposto do cartão.

Uso: bun run tmp:rename-card-tax-fees [--apply]

Usa apenas a regra ativa do país e da moeda de cada cartão, como a conciliação automática.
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

interface PurchaseFee {
	amount: number;
	name: string;
	type: "FIXED" | "PERCENTAGE";
}

const cards = await queryRaw<{ id: string; userId: string }>(
	`SELECT c."id", a."userId" FROM "CreditCard" c JOIN "FinancialAccount" a ON a."id"=c."financialAccountId" ORDER BY c."id"`,
);
let planned = 0;
let renamed = 0;
for (const card of cards) {
	const rule = await getCardTaxRuleForCard(card.id);
	const feeName = rule?.feeName;
	if (!rule || !feeName) continue;
	const book = await readCreditBook(card.userId, card.id, false);
	const changes = new Map<string, PurchaseFee[]>();
	for (const purchase of book.purchases) {
		const fees = purchase.fees ?? [];
		let changed = false;
		const next = fees.map(fee => {
			if (fee.name === feeName || !matchesCardTaxDescription(fee.name, rule)) return fee;
			changed = true;
			planned++;
			console.log(
				`  ${purchase.purchaseDate} ${card.id} "${purchase.description}": "${fee.name}" -> "${feeName}"`,
			);
			return { ...fee, name: feeName };
		});
		if (changed) changes.set(purchase.id, next);
	}
	if (!apply || !changes.size) continue;
	renamed += await withWorkerCacheWrite(
		await affectedUsers(card.userId),
		[...SYNC_NAMESPACES, `credit-cards:${card.id}:statements`],
		() =>
			mutateCreditBook(card.userId, card.id, book => {
				let count = 0;
				const now = new Date().toISOString();
				for (const purchase of book.purchases) {
					const next = changes.get(purchase.id);
					if (!next) continue;
					const previous = purchase.fees ?? [];
					count += next.filter((fee, index) => fee.name !== previous[index]?.name).length;
					purchase.fees = next;
					purchase.updatedAt = now;
				}
				return count;
			}),
	);
}
console.log(apply ? `Renomeadas: ${renamed} taxas` : `Renomearia (simulação): ${planned} taxas`);
await closeDatabase();
process.exit(0);
