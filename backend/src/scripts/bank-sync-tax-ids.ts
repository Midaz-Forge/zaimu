import {
	applyCounterparties,
	inferConnectionHolder,
	listConnectionTargets,
	readConnectionParties,
	setConnectionHolder,
} from "~/modules/bank-sync/application/connection-tax-ids";
import { findContactTransferPairs } from "~/modules/bank-sync/application/match-contact-transfers";
import { closeDatabase, withRawTransaction } from "~/shared/infra/sql";

const help = `Documentos usados para reconhecer transferências entre conhecidos.

Uso: bun run bank-sync:tax-ids <comando> [--apply]

  list                  Conexões autorizadas e se já têm o titular
  holder <conexão>...   Grava o titular; o CPF ou CNPJ vem pela entrada padrão, nunca como argumento
  infer <conexão>...    Descobre o titular pelas transferências que as outras conexões fizeram com a conta
  history               Relê o histórico no provedor, grava a contraparte nos registros que não a têm e mostra
                        quantas transferências entre conhecidos a próxima busca vai unir

Guarda só o HMAC e, do titular, os dígitos finais; nunca mostra o documento. Sem --apply nada é gravado.`;

class DryRun extends Error {}
const args = process.argv.slice(2).filter(arg => arg !== "--apply");
const apply = process.argv.includes("--apply");
const [command, ...ids] = args;
const unknown = args.find(arg => arg.startsWith("-") && arg !== "--help");
if (unknown) throw new Error(`Opção desconhecida: ${unknown}`);

try {
	if (!command || !["history", "holder", "infer", "list"].includes(command)) console.log(help);
	else {
		if (!process.env.TAX_ID_HASH_KEY) throw new Error("TAX_ID_HASH_KEY não definida");
		const connections = await listConnectionTargets();
		const targets = ids.map(id => {
			const found = connections.filter(connection => connection.id.startsWith(id));
			if (found.length !== 1) throw new Error(`Conexão não encontrada ou ambígua: ${id}`);
			return found[0]!;
		});
		if ((command === "holder" || command === "infer") && !targets.length)
			throw new Error("Informe ao menos uma conexão");
		const name = (connection: (typeof connections)[number]) =>
			`${connection.id.slice(0, 8)} ${connection.userName} - ${connection.bankName}`;
		const typed = command === "holder" ? (await Bun.stdin.text()).replace(/[.\-/\s]/g, "") : "";
		const readings =
			command === "infer" || command === "history" ? await readConnectionParties(connections) : [];
		await withRawTransaction(async () => {
			if (command === "list")
				for (const connection of connections)
					console.log(`${name(connection)}: ${connection.hasHolder ? "com" : "sem"} titular`);
			for (const connection of targets) {
				const inferred = command === "infer" ? inferConnectionHolder(connection.id, readings) : null;
				if (command === "infer" && !inferred) {
					console.log(`${name(connection)}: titular não identificado com segurança`);
					continue;
				}
				await setConnectionHolder(connection, inferred?.taxId ?? typed);
				console.log(
					`${name(connection)}: titular definido${inferred ? ` por ${inferred.counted} transferências` : ""}`,
				);
			}
			if (command === "history") {
				console.log(
					`Contas com falha: ${readings.reduce((total, r) => total + r.failedAccounts, 0)}`,
				);
				console.log(`Registros que recebem a contraparte: ${await applyCounterparties(readings)}`);
				const pairs = new Set<string>();
				for (const userId of new Set(connections.map(connection => connection.userId)))
					for (const pair of await findContactTransferPairs(userId))
						pairs.add(pair.outgoingRecordId);
				console.log(`Transferências entre conhecidos a unir na próxima busca: ${pairs.size}`);
			}
			if (!apply) throw new DryRun();
		});
	}
} catch (error) {
	if (!(error instanceof DryRun)) throw error;
	if (command !== "list") console.log("Simulação: nada foi gravado. Use --apply.");
} finally {
	await closeDatabase();
}
