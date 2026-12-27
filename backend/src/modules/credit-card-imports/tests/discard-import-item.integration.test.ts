import { afterAll, beforeAll, expect, test } from "bun:test";
import { Client } from "pg";
import { requireFixtureUrl } from "../../../../../scripts/testing/fixture";

const testUrl = requireFixtureUrl("NORMALIZED_PURCHASE_TEST_URL");
let client: Client;
let discard: typeof import("../application/discard-import-item").discardImportItem;
const itemCount = async (batch: string) =>
	Number(
		(
			await client.query(
				`SELECT COUNT(*) AS "count" FROM "CreditCardImportItem" WHERE "creditCardImportId"=$1`,
				[batch],
			)
		).rows[0].count,
	);
const status = async (batch: string) =>
	(await client.query(`SELECT "status" FROM "CreditCardImport" WHERE "id"=$1`, [batch])).rows[0].status;

beforeAll(async () => {
	process.env.DATABASE_URL = testUrl;
	process.env.REDIS_URL = requireFixtureUrl("CACHE_TEST_REDIS_URL");
	process.env.BETTER_AUTH_SECRETS = "1:local-discard-import-secret-123456789";
	process.env.BETTER_AUTH_URL = "http://localhost:3333";
	discard = (await import("../application/discard-import-item")).discardImportItem;
	client = new Client({ connectionString: testUrl });
	await client.connect();
	await client.query(`
 INSERT INTO "user" ("id", "email", "name") VALUES ('discard-user', 'discard@example.test', 'Teste'), ('discard-other', 'discard-other@example.test', 'Outro');
 INSERT INTO "FinancialInstitution" ("id", "userId", "name", "normalizedName") VALUES ('discard-bank', 'discard-user', 'Banco', 'banco');
 INSERT INTO "FinancialAccount" ("id", "userId", "name", "type", "institutionId") VALUES ('discard-account', 'discard-user', 'Cartão', 'CREDIT_CARD', 'discard-bank');
 INSERT INTO "CreditCard" ("id", "financialAccountId", "creditLimit", "statementDay", "dueDay") VALUES ('discard-card', 'discard-account', 5000, 10, 20);
 INSERT INTO "CreditCardImport" ("id", "userId", "creditCardId", "provider", "fileName", "statementDate", "dueDate") VALUES
 ('discard-batch', 'discard-user', 'discard-card', 'INTER', 'invoice.pdf', '2026-06-10', '2026-06-20'),
 ('discard-batch-2', 'discard-user', 'discard-card', 'INTER', 'invoice2.pdf', '2026-07-10', '2026-07-20');
 INSERT INTO "CreditCardImportItem" ("id", "creditCardImportId", "externalId", "purchaseDate", "description", "totalAmount", "installmentAmount", "isStatementCharge", "metadataMissing") VALUES
 ('discard-purchase', 'discard-batch', 'discard-ext-1', '2026-06-05', 'Compra original', 50, 50, false, '[]'::json),
 ('discard-dependent', 'discard-batch', 'discard-ext-2', '2026-06-06', '[import-source:discard-purchase] Dependente', 10, 10, false, '[]'::json),
 ('discard-orphan', 'discard-batch', 'discard-ext-3', '2026-06-07', 'Antecipação sem original', -20, -20, false, '[]'::json),
 ('discard-only', 'discard-batch-2', 'discard-ext-4', '2026-07-05', 'Único', 5, 5, false, '[]'::json);
 `);
});
afterAll(async () => {
	await client?.query(`DELETE FROM "user" WHERE "id" IN ('discard-user','discard-other')`);
	await client?.end();
	await (await import("~/shared/infra/sql")).closeDatabase();
});

test("discarding one item keeps the batch pending and leaves the other items", async () => {
	expect(await discard("discard-user", "discard-batch", "discard-orphan")).toEqual({
		finished: false,
		pendingItemCount: 2,
		removedItemIds: ["discard-orphan"],
	});
	expect(await status("discard-batch")).toBe("PENDING");
});

test("an item other items depend on cannot be discarded", async () => {
	await expect(discard("discard-user", "discard-batch", "discard-purchase")).rejects.toThrow();
	expect(await itemCount("discard-batch")).toBe(2);
});

test("other users cannot discard and unknown items are rejected", async () => {
	await expect(discard("discard-other", "discard-batch", "discard-dependent")).rejects.toThrow();
	await expect(discard("discard-user", "discard-batch", "missing")).rejects.toThrow();
	expect(await itemCount("discard-batch")).toBe(2);
});

test("discarding the last item closes the batch", async () => {
	expect(await discard("discard-user", "discard-batch-2", "discard-only")).toEqual({
		finished: true,
		pendingItemCount: 0,
		removedItemIds: ["discard-only"],
	});
	expect(await status("discard-batch-2")).toBe("APPROVED");
	await expect(discard("discard-user", "discard-batch-2", "discard-only")).rejects.toThrow();
});

test("discarding a pending item rewinds the sync cursor to its bank date", async () => {
	await client.query(`
		INSERT INTO "CreditCardImportItem" ("id", "creditCardImportId", "externalId", "purchaseDate", "description", "totalAmount", "installmentAmount", "isStatementCharge", "metadataMissing") VALUES
		('discard-rewind', 'discard-batch', 'discard-ext-rewind', '2026-06-05', 'Rewind alvo', 5, 5, false, '[]'::json);
		INSERT INTO "BankSyncConnection" ("id", "userId", "provider", "externalId", "bankName", "status", "remoteAccounts") VALUES ('discard-conn', 'discard-user', 'POLP', 'item', 'Bank', 'AUTHORISED', '[]');
		INSERT INTO "BankSyncBinding" ("id", "connectionId", "creditCardId", "remoteAccountId", "syncedThrough") VALUES ('discard-binding', 'discard-conn', 'discard-card', 'discard-remote', '2026-06-10T00:00:00Z');
		INSERT INTO "BankSyncRecord" ("id", "identity", "userId", "remoteAccountId", "reviewItemId", "snapshot", "state") VALUES ('discard-record', 'polp:discard-rewind', 'discard-user', 'discard-remote', 'discard-rewind', '{"date":"2026-06-05"}'::jsonb, 'REVIEW');
	`);
	try {
		const cursor = async () =>
			new Date(
				String(
					(
						await client.query<{ syncedThrough: unknown }>(
							`SELECT "syncedThrough" FROM "BankSyncBinding" WHERE "id"='discard-binding'`,
						)
					).rows[0]!.syncedThrough,
				),
			)
				.toISOString()
				.slice(0, 10);
		expect(await cursor()).toBe("2026-06-10");

		expect(await discard("discard-user", "discard-batch", "discard-rewind")).toEqual({
			finished: false,
			pendingItemCount: 2,
			removedItemIds: ["discard-rewind"],
		});
		expect(await cursor()).toBe("2026-06-05");
		expect(
			(await client.query(`SELECT 1 FROM "BankSyncRecord" WHERE "id"='discard-record'`)).rows,
		).toHaveLength(0);
	} finally {
		await client.query(`
			DELETE FROM "BankSyncRecord" WHERE "id"='discard-record';
			DELETE FROM "BankSyncBinding" WHERE "id"='discard-binding';
			DELETE FROM "BankSyncConnection" WHERE "id"='discard-conn';
			DELETE FROM "CreditCardImportItem" WHERE "id"='discard-rewind';
		`);
	}
});
