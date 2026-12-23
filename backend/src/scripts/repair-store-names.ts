import { applyStoreNames } from "~/modules/stores/application/apply-store-names";
import { closeDatabase, withRawTransaction } from "~/shared/infra/sql";

const help = `Alinha o nome da loja dos lançamentos ao catálogo global, diretamente no banco.

Uso: bun run stores:repair-names [--apply]

Serve para lançamentos anteriores ao catálogo global, em que a mesma loja aparece com outra caixa ou espaços.
Renomear ou juntar lojas pelo aplicativo já atualiza os lançamentos. Depois de aplicar, o cache das listas
expira sozinho; para atualizar na hora, use o script invalidate-cache.

Sem --apply: simulação, nenhuma gravação.`;

class DryRun extends Error {}

const args = process.argv.slice(2);
if (args.includes("--help")) {
	console.log(help);
	process.exit(0);
}
const apply = args.includes("--apply");
try {
	await withRawTransaction(async query => {
		console.log(`${await applyStoreNames(query)} registros com nome diferente do catálogo`);
		if (!apply) throw new DryRun();
	});
	console.log("Nomes atualizados.");
} catch (error) {
	if (!(error instanceof DryRun)) throw error;
	console.log("Simulação: nada foi gravado. Use --apply.");
} finally {
	await closeDatabase();
}
