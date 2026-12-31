import { queryRaw } from "~/shared/infra/sql";
import { connectionHolder } from "../domain/holder";
import { inferHolder, type PartyMovement } from "../domain/infer-holder";
import type { RemoteAccount } from "../domain/remote";
import { hashTaxId } from "../domain/tax-id-hash";
import { findProvider } from "../infra/providers";

interface ConnectionTarget extends Record<string, unknown> {
	bankName: string;
	country: string | null;
	hasHolder: boolean;
	id: string;
	provider: string;
	remoteAccounts: RemoteAccount[];
	userId: string;
	userName: string;
}
export interface ConnectionReading {
	connection: ConnectionTarget;
	failedAccounts: number;
	/** Documents at the other side by remote account and bank identity. Kept in memory only. */
	movements: (PartyMovement & { identity: string; remoteAccountId: string })[];
}

export const listConnectionTargets = () =>
	queryRaw<ConnectionTarget>(
		`SELECT c."id", c."userId", u."name" AS "userName", u."preferredCountry" AS "country", c."bankName", c."provider", c."remoteAccounts", c."holderTaxIdHash" IS NOT NULL AS "hasHolder"
		 FROM "BankSyncConnection" c JOIN "user" u ON u."id"=c."userId" WHERE c."status"='AUTHORISED' ORDER BY u."name", c."bankName", c."id"`,
	);

/** Reads the bank accounts' whole history; nothing is written. Banks are read side by side, the client paces itself. */
export async function readConnectionParties(connections: readonly ConnectionTarget[]) {
	return Promise.all(
		connections.map(async (connection): Promise<ConnectionReading> => {
			const reading: ConnectionReading = { connection, failedAccounts: 0, movements: [] };
			const provider = findProvider(connection.provider);
			if (!provider?.available())
				return { ...reading, failedAccounts: connection.remoteAccounts.length };
			for (const account of connection.remoteAccounts.filter(({ kind }) => kind === "BANK"))
				try {
					for await (const page of provider.transactions({ id: account.id, kind: "BANK" }))
						for (const transaction of page)
							reading.movements.push({
								amount: transaction.amount,
								at: Date.parse(
									`${transaction.date.slice(0, 10)}T${transaction.purchaseTime ?? "00:00:00"}Z`,
								),
								identity: `${transaction.provider.toLowerCase()}:${transaction.id}`,
								partyTaxId: transaction.partyTaxId ?? null,
								remoteAccountId: account.id,
							});
				} catch {
					reading.failedAccounts++;
				}
			return reading;
		}),
	);
}

export function inferConnectionHolder(connectionId: string, readings: readonly ConnectionReading[]) {
	const own = readings.find(({ connection }) => connection.id === connectionId)?.movements ?? [];
	return inferHolder(
		own,
		readings
			.filter(({ connection }) => connection.id !== connectionId)
			.flatMap(({ movements }) => movements),
	);
}

/** Stores the masked ending and the fingerprint of the holder's document, as authorizing the connection does. */
export async function setConnectionHolder(connection: ConnectionTarget, taxId: string) {
	const hash = hashTaxId(taxId);
	const credentials =
		connection.country && findProvider(connection.provider)?.credentials[connection.country];
	if (!hash || !credentials)
		throw new Error("Documento inválido, sem TAX_ID_HASH_KEY ou país não atendido");
	const business = taxId.length === credentials.business?.digits;
	const { ending, label } = connectionHolder(
		business ? { businessTaxId: taxId, taxId: "" } : { taxId },
		credentials,
	);
	await queryRaw(
		`UPDATE "BankSyncConnection" SET "holderTaxIdHash"=$2, "holderTaxIdLabel"=$3, "holderTaxIdEnding"=$4 WHERE "id"=$1`,
		[connection.id, hash, label, ending],
	);
}

/** Stores the fingerprint of the other side on the records read before it was kept. Returns how many got one. */
export async function applyCounterparties(readings: readonly ConnectionReading[]) {
	let records = 0;
	for (const { connection, movements } of readings)
		for (const [remoteAccountId, group] of Map.groupBy(movements, movement => movement.remoteAccountId)) {
			const hashed = group.flatMap(({ identity, partyTaxId }) => {
				const hash = hashTaxId(partyTaxId);
				return hash ? [{ hash, identity }] : [];
			});
			if (!hashed.length) continue;
			const updated = await queryRaw<{ id: string }>(
				`UPDATE "BankSyncRecord" r SET "counterpartyTaxIdHash"=found."hash"
				 FROM (SELECT DISTINCT ON (i."recordId") i."recordId", input."hash" FROM unnest($3::text[], $4::text[]) AS input("identity","hash")
				   JOIN "BankSyncIdentity" i ON i."userId"=$1 AND i."remoteAccountId"=$2 AND i."externalId"=input."identity") found
				 WHERE r."id"=found."recordId" AND r."counterpartyTaxIdHash" IS NULL RETURNING r."id"`,
				[
					connection.userId,
					remoteAccountId,
					hashed.map(row => row.identity),
					hashed.map(row => row.hash),
				],
			);
			records += updated.length;
		}
	return records;
}
