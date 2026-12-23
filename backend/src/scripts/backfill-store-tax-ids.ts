import { applyStoreTaxIds, readStoreTaxIds } from "~/modules/bank-sync/application/backfill-store-tax-ids";
import { bankSyncAvailable } from "~/modules/bank-sync/infra/providers";
import { closeDatabase, withRawTransaction } from "~/shared/infra/sql";

const help = `Preenche o CNPJ das lojas a partir do histórico da sincronização bancária.

Uso: bun run stores:backfill-cnpj [--user ID] [--apply]

Relê no provedor todas as transações das contas e cartões vinculados e ativos, guarda o CNPJ nos registros que
não o têm e associa cada CNPJ a uma loja: primeiro às lojas que os usuários escolheram nos lançamentos; o que
sobrar, à loja já cadastrada com o nome informado pelo banco. Não importa nem altera lançamentos, revisões ou
saldos, não cria lojas, e nunca guarda CPF. Mostra só contagens.

Sem --apply: consulta o provedor e simula, sem gravar nada.`;

class DryRun extends Error {}

const args = process.argv.slice(2);
if (args.includes("--help")) {
	console.log(help);
	process.exit(0);
}
const apply = args.includes("--apply");
const userFlag = args.indexOf("--user");
const userId = userFlag >= 0 ? args[userFlag + 1] : null;
if (userFlag >= 0 && !userId) throw new Error("--user exige um id");
for (const [index, arg] of args.entries())
	if (arg !== "--apply" && index !== userFlag && (userFlag < 0 || index !== userFlag + 1))
		throw new Error(`Opção desconhecida: ${arg}`);
if (!bankSyncAvailable()) throw new Error("Sincronização bancária indisponível neste ambiente");

const share = (part: number, total: number) =>
	`${part} de ${total}${total ? ` (${Math.round((part / total) * 100)}%)` : ""}`;
try {
	const readings = await readStoreTaxIds(userId);
	const sum = (value: (reading: (typeof readings)[number]) => number) =>
		readings.reduce((total, reading) => total + value(reading), 0);
	console.log(`Contas e cartões lidos: ${readings.length}, ${sum(r => r.failedAccounts)} com falha`);
	console.log(
		`Transações com CNPJ: ${share(
			sum(r => r.taxIds.size),
			sum(r => r.transactions),
		)}`,
	);
	console.log(
		`Estornos de cartão com CNPJ: ${share(
			sum(r => r.refundsWithTaxId),
			sum(r => r.refunds),
		)}`,
	);
	await withRawTransaction(async () => {
		const { chosen, named, records } = await applyStoreTaxIds(readings);
		console.log(`Registros que recebem CNPJ: ${records}`);
		console.log(`Associações pela loja escolhida pelo usuário: ${chosen}; pelo nome do banco: ${named}`);
		if (!apply) throw new DryRun();
	});
	console.log("CNPJs gravados.");
} catch (error) {
	if (!(error instanceof DryRun)) throw error;
	console.log("Simulação: nada foi gravado. Use --apply.");
} finally {
	await closeDatabase();
}
