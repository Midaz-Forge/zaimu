import { learnStoreTaxIds, linkBankNamedStores } from "~/modules/stores/application/store-tax-ids";
import { normalizeCnpj } from "~/modules/stores/domain/cnpj";
import { queryRaw } from "~/shared/infra/sql";
import type { BankSyncProvider } from "../domain/provider";
import type { RemoteAccount } from "../domain/remote";
import { findProvider } from "../infra/providers";

export interface TaxIdReading {
	/** Company number by the bank's transaction identity. */
	taxIds: Map<string, string>;
	failedAccounts: number;
	refunds: number;
	refundsWithTaxId: number;
	remoteAccountId: string;
	transactions: number;
	userId: string;
}

/** Reads an account's whole history again; a card's purchases come from its bills and from what no bill holds yet. */
async function* history(provider: BankSyncProvider, id: string, card: boolean) {
	if (card) for (const bill of await provider.bills({ id })) yield* provider.billTransactions({ id }, bill);
	yield* provider.transactions({ id, kind: card ? "CREDIT" : "BANK" });
}

/** Only reads from the providers: nothing is written, so it runs outside any transaction. */
export async function readStoreTaxIds(onlyUserId: string | null = null): Promise<TaxIdReading[]> {
	const accounts = await queryRaw<{
		card: boolean;
		provider: string;
		remoteAccountId: string;
		remoteAccounts: RemoteAccount[];
		userId: string;
	}>(
		`SELECT c."userId", c."provider", c."remoteAccounts", b."remoteAccountId", b."creditCardId" IS NOT NULL AS "card"
		 FROM "BankSyncBinding" b JOIN "BankSyncConnection" c ON c."id"=b."connectionId"
		 WHERE NOT b."paused" AND c."status"='AUTHORISED' AND ($1::text IS NULL OR c."userId"=$1) ORDER BY c."userId", b."id"`,
		[onlyUserId],
	);
	const readings: TaxIdReading[] = [];
	for (const { card, provider: providerId, remoteAccountId, remoteAccounts, userId } of accounts) {
		const kind = remoteAccounts.find(account => account.id === remoteAccountId)?.kind;
		const provider = findProvider(providerId);
		if (kind === "INVESTMENT" || !provider?.available()) continue;
		const seen = new Set<string>();
		const reading: TaxIdReading = {
			failedAccounts: 0,
			refunds: 0,
			refundsWithTaxId: 0,
			remoteAccountId,
			taxIds: new Map(),
			transactions: 0,
			userId,
		};
		try {
			for await (const page of history(provider, remoteAccountId, card))
				for (const transaction of page) {
					const identity = `${transaction.provider.toLowerCase()}:${transaction.id}`;
					if (seen.has(identity)) continue;
					seen.add(identity);
					const taxId = normalizeCnpj(transaction.counterpartyTaxId);
					if (taxId) reading.taxIds.set(identity, taxId);
					if (card && transaction.amount < 0 && transaction.category === "REFUND") {
						reading.refunds++;
						if (taxId) reading.refundsWithTaxId++;
					}
				}
		} catch {
			// One account failing keeps what it already gave and never stops the others.
			reading.failedAccounts = 1;
		}
		reading.transactions = seen.size;
		readings.push(reading);
	}
	return readings;
}

/**
 * Stores the numbers on the records that lack them and links them to the catalog. The stores users gave to their
 * entries are learnt for everybody first, so the bank's own name only answers for a CNPJ nobody has chosen. Entries,
 * reviews and the read checkpoint are not touched.
 */
export async function applyStoreTaxIds(readings: readonly TaxIdReading[]) {
	let records = 0;
	for (const { remoteAccountId, taxIds, userId } of readings) {
		if (!taxIds.size) continue;
		const updated = await queryRaw<{ id: string }>(
			`UPDATE "BankSyncRecord" r SET "snapshot"=jsonb_set(r."snapshot"::jsonb, '{storeTaxId}', to_jsonb(found."taxId"))
			 FROM (SELECT DISTINCT ON (i."recordId") i."recordId", input."taxId" FROM unnest($3::text[], $4::text[]) AS input("identity","taxId")
			   JOIN "BankSyncIdentity" i ON i."userId"=$1 AND i."remoteAccountId"=$2 AND i."externalId"=input."identity") found
			 WHERE r."id"=found."recordId" AND r."snapshot"->>'operation' IS NOT NULL AND r."snapshot"->>'storeTaxId' IS NULL
			 RETURNING r."id"`,
			[userId, remoteAccountId, [...taxIds.keys()], [...taxIds.values()]],
		);
		records += updated.length;
	}
	let chosen = 0;
	for (const userId of new Set(readings.map(reading => reading.userId)))
		chosen += await learnStoreTaxIds(userId);
	return { chosen, named: await linkBankNamedStores(), records };
}
