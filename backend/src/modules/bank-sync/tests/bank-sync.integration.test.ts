import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { createEventEnvelope } from "~/shared/application/events";
import { requireFixtureUrl } from "../../../../../scripts/testing/fixture";
import type { Binding } from "../application/candidates";
import type { RecordContext } from "../application/record-context";
import { normalizeTransaction } from "../domain/normalize";
import type { WebhookSignal } from "../domain/remote";

const url = requireFixtureUrl("BANK_SYNC_TEST_URL");
const originalFetch = globalThis.fetch;
let sql: typeof import("~/shared/infra/sql");
let processRecord: typeof import("../application/process-record").processRecord;
let startSync: typeof import("../application/sync").startSync;
let applyClosedBillTotals: typeof import("../application/closed-bill-totals").applyClosedBillTotals;
let disconnect: typeof import("../application/configuration").disconnect;
let saveBinding: typeof import("../application/configuration").saveBinding;
const binding: Binding = {
	connectionId: "connection",
	creditCardId: null,
	financialAccountId: "account",
	id: "binding",
	paused: false,
	remoteAccountId: "remote",
	syncedThrough: null,
};
interface PolpRequest {
	method: string;
	path: string;
	search: string;
}
/** Simulated Polp transport: custom handlers first, then consent/account defaults. Nothing leaves the machine. */
const polpMock = (handler: (request: PolpRequest) => Response | null) =>
	(async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
		const url = new URL(String(input));
		const request = {
			method: init?.method ?? "GET",
			path: url.pathname.replace(/^\/api\/v2(\/sandbox)?/, ""),
			search: url.search,
		};
		const custom = handler(request);
		if (custom) return custom;
		const consent = request.path.match(/^\/consents\/([^/]+)(\/accounts|\/credit-cards)?$/);
		if (consent && request.method === "GET") {
			if (!consent[2])
				return Response.json({
					data: { id: consent[1], institution: { name: "Banco Teste" }, status: "AUTHORISED" },
				});
			if (consent[2] === "/credit-cards") return Response.json({ data: [], meta: {} });
			const accountId =
				{ item: "remote", "item-two": "remote-two" }[consent[1]] ?? `${consent[1]}-account`;
			return Response.json({ data: [{ currency: "BRL", id: accountId, number: "1" }], meta: {} });
		}
		if (/^\/consents\/[^/]+\/((bank|credit)-fixed-incomes|loans|financings)$/.test(request.path))
			return Response.json({ data: [], meta: {} });
		if (/^\/accounts\/[^/]+$/.test(request.path) && request.method === "GET")
			return Response.json({ data: { balance: null } });
		throw new Error("Unexpected outbound request blocked");
	}) as unknown as typeof fetch;
const accountTransaction = (id: string, amount: string) => ({
	completed_authorised_payment_type: "TRANSACAO_EFETIVADA",
	credit_debit_type: "DEBITO",
	id,
	transaction_amount: { amount, currency: "BRL" },
	transaction_date: "2026-05-01",
	transaction_name: `Worker ${id}`,
	type: "PIX",
});
const syncEvent = (runId: string) =>
	createEventEnvelope({
		aggregateId: runId,
		aggregateType: "bankSync",
		correlationId: runId,
		eventType: "command.bank-sync-sync",
		payload: { runId, userId: "owner" },
		userIds: ["owner"],
	});
const createSignalEvent = (signal: WebhookSignal) =>
	createEventEnvelope({
		aggregateId: "signal",
		aggregateType: "bankSync",
		correlationId: "signal",
		eventType: "command.bank-sync-signal",
		payload: { signal, userId: "owner" },
		userIds: ["owner"],
	});
const remote = (id = "first", changes = {}) =>
	normalizeTransaction(
		{
			accountId: "remote",
			amount: -100,
			date: "2026-01-15",
			description: "Mercado",
			id,
			provider: "POLP",
			...changes,
		},
		false,
	);
async function processRemote(input = remote(), target = binding, userId = "owner", context?: RecordContext) {
	return sql.withRawTransaction(async () => {
		await sql.queryRaw('SELECT "userId" FROM "BankSyncConfig" WHERE "userId"=$1 FOR UPDATE', [userId]);
		return processRecord(userId, target, input, undefined, context);
	});
}
describe("bank sync local integration", () => {
	beforeAll(async () => {
		globalThis.fetch = (async () => {
			throw new Error("Unexpected external request in local bank sync integration");
		}) as unknown as typeof fetch;
		process.env.DATABASE_URL = url;
		process.env.POLP_API_CLIENT = "test-client";
		process.env.POLP_API_SECRET = "test-secret";
		process.env.POLP_WEBHOOK_SECRET = "test-hook";
		process.env.REDIS_URL = requireFixtureUrl("CACHE_TEST_REDIS_URL");
		sql = await import("~/shared/infra/sql");
		({ processRecord } = await import("../application/process-record"));
		({ startSync } = await import("../application/sync"));
		({ applyClosedBillTotals } = await import("../application/closed-bill-totals"));
		({ disconnect, saveBinding } = await import("../application/configuration"));
		await sql.executeRaw(
			`INSERT INTO "Asset" ("code","kind","name","decimals") VALUES ('BRL','FIAT','Brazilian real',2),('USD','FIAT','US dollar',2),('EUR','FIAT','Euro',2) ON CONFLICT DO NOTHING`,
		);
		await sql.executeRaw(`INSERT INTO "user" ("id","email","name") VALUES ('owner','owner@example.test','Owner'),('other','other@example.test','Other');
   WITH inserted_accounts AS (INSERT INTO "FinancialAccount" ("id","userId","type") VALUES ('account','owner','CHECKING'),('other-account','other','CHECKING') RETURNING "id") INSERT INTO "FinancialAccountAsset" ("financialAccountId","assetCode","balance") VALUES ('account','BRL',0),('other-account','BRL',0);
   INSERT INTO "BankSyncConfig" ("userId") VALUES ('owner'),('other');
   INSERT INTO "BankSyncConnection" ("id","userId","provider","externalId","bankName","status","remoteAccounts") VALUES ('connection','owner','POLP','item','Bank','AUTHORISED','[]');
   INSERT INTO "BankSyncBinding" ("id","connectionId","remoteAccountId","financialAccountId") VALUES ('binding','connection','remote','account');`);
	}, 120000);
	afterAll(async () => {
		globalThis.fetch = originalFetch;
		if (sql) await sql.closeDatabase();
	});
	test("yield sync replaces calculated value and keeps its local identity on correction", async () => {
		await sql.executeRaw(
			`INSERT INTO "FinancialAccountYield" ("id","financialAccountId","date","amount","kind","origin","time","assetCode") VALUES ('calculated-yield','account','2026-03-02',1,'AUTOMATIC','SYSTEM','18:45','BRL')`,
		);
		const input = {
			...remote("yield", { amount: 2, date: "2026-03-02", description: "Rendimentos" }),
			time: "12:30",
		};
		expect(await processRemote(input)).toBe("imported");
		expect(await processRemote(input)).toBe("unchanged");
		const [saved] = await sql.queryRaw<{ id: string; amount: string; kind: string; time: string | null }>(
			`SELECT "id","amount"::text AS "amount","kind","time" FROM "FinancialAccountYield" WHERE "financialAccountId"='account' AND "date"='2026-03-02'`,
		);
		expect(saved).toMatchObject({
			amount: "2.000000000000000000",
			id: "calculated-yield",
			kind: "MANUAL",
			time: "18:45:00",
		});
		const [record] = await sql.queryRaw<{ localKind: string; localId: string; state: string }>(
			`SELECT "localKind","localId","state" FROM "BankSyncRecord" WHERE "identity"='polp:yield'`,
		);
		expect(record).toMatchObject({ localId: saved.id, localKind: "YIELD", state: "APPLIED" });
		expect(await processRemote({ ...input, amount: 3, time: null })).toBe("imported");
		expect(
			(
				await sql.queryRaw<{ amount: string; time: string }>(
					`SELECT "amount"::text AS "amount","time" FROM "FinancialAccountYield" WHERE "id"=$1`,
					[saved.id],
				)
			)[0],
		).toMatchObject({ amount: "3.000000000000000000", time: "18:45:00" });
	});

	test("yield imports use bank time for new entries and existing entries without a time", async () => {
		await sql.executeRaw(
			`INSERT INTO "FinancialAccountYield" ("id","financialAccountId","date","amount","kind","origin","assetCode") VALUES ('untimed-yield','account','2026-03-03',1,'AUTOMATIC','SYSTEM','BRL')`,
		);
		for (const date of ["2026-03-03", "2026-03-04"]) {
			const input = {
				...remote(`yield-${date}`, { amount: 2, date, description: "Rendimentos" }),
				time: "12:30",
			};
			expect(await processRemote(input)).toBe("imported");
			const [saved] = await sql.queryRaw<{ id: string; time: string }>(
				`SELECT "id","time" FROM "FinancialAccountYield" WHERE "financialAccountId"='account' AND "date"=$1`,
				[date],
			);
			expect(saved.time).toBe("12:30:00");
			if (date === "2026-03-03") expect(saved.id).toBe("untimed-yield");
		}
	});

	test("a movement confirms the transfer an associated person registered, once", async () => {
		await sql.executeRaw(
			`INSERT INTO "Transaction" ("id","userId","type","amount","originalAmount","date","time","counterpartUserId","counterpartTransactionId","linkedByUserId","awaitingAccountSide") VALUES ('awaiting','owner','TRANSFER',70,70,'2026-01-20','21:00','other','sent','other','DESTINATION')`,
		);
		const input = remote("received", { amount: 70, date: "2026-01-20", description: "PIX recebido" });
		expect(await processRemote(input)).toBe("linked");
		expect(await processRemote(input)).toBe("unchanged");
		const [saved] = await sql.queryRaw<Record<string, unknown>>(
			`SELECT t."destinationFinancialAccountId",t."awaitingAccountSide",(SELECT r."localId" FROM "BankSyncRecord" r WHERE r."identity"='polp:received') AS "localId" FROM "Transaction" t WHERE t."id"='awaiting'`,
		);
		expect(saved).toEqual({
			awaitingAccountSide: null,
			destinationFinancialAccountId: "account",
			localId: "awaiting",
		});
		// Another movement of the same value is another transaction.
		expect(await processRemote(remote("received-again", { amount: 70, date: "2026-01-20" }))).toBe(
			"imported",
		);
		await sql.executeRaw(
			`DELETE FROM "BankSyncRecord" WHERE "identity" IN ('polp:received','polp:received-again')`,
		);
		await sql.executeRaw(`DELETE FROM "Transaction" WHERE "date"='2026-01-20'`);
	});

	test("repeated and concurrent deliveries materialize once", async () => {
		expect(await processRemote()).toBe("imported");
		expect(await processRemote()).toBe("unchanged");
		await Promise.all([
			processRemote(remote("concurrent", { date: "2026-01-16" })),
			processRemote(remote("concurrent", { date: "2026-01-16" })),
		]);
		expect(
			(
				await sql.queryRaw<{ count: number }>(
					'SELECT count(*)::integer AS "count" FROM "Transaction"',
				)
			)[0].count,
		).toBe(2);
	});
	test("user isolation and reconnection aliases", async () => {
		expect(
			await processRemote(
				remote("first"),
				{ ...binding, financialAccountId: "other-account" },
				"other",
			),
		).toBe("imported");
		// A reconnection brings a new remote account: it adopts the entries the old one had bound.
		expect(
			await processRemote(remote("reconnected", { description: " MERCADO " }), {
				...binding,
				remoteAccountId: "remote-reconnected",
			}),
		).toBe("linked");
		expect(
			(
				await sql.queryRaw<{ count: number }>(
					'SELECT count(*)::integer AS "count" FROM "Transaction" WHERE "userId"=$1',
					["owner"],
				)
			)[0].count,
		).toBe(2);
	});
	test("corrections apply without edits and preserve locally edited records", async () => {
		expect(await processRemote(remote("first", { amount: -120 }))).toBe("imported");
		const [record] = await sql.queryRaw<{ localId: string }>(
			'SELECT "localId" FROM "BankSyncRecord" WHERE "userId"=$1 AND "identity"=$2',
			["owner", "polp:first"],
		);
		await sql.executeRaw('UPDATE "Transaction" SET "description"=$2 WHERE "id"=$1', [
			record.localId,
			"Local edit",
		]);
		expect(await processRemote(remote("first", { amount: -120 }))).toBe("unchanged");
		expect(await processRemote(remote("first", { amount: -130 }))).toBe("pending");
		const [local] = await sql.queryRaw<{ description: string; amount: number }>(
			'SELECT "description","amount" FROM "Transaction" WHERE "id"=$1',
			[record.localId],
		);
		expect(local.description).toBe("Local edit");
		expect(local.amount).toBe(120);
		expect(await processRemote(remote("first", { amount: -130 }))).toBe("unchanged");
	});
	test("an imported entry left without any account returns to the bound account, keeping local edits", async () => {
		expect(await processRemote(remote("orphan", { amount: -75 }))).toBe("imported");
		const [record] = await sql.queryRaw<{ localId: string }>(
			'SELECT "localId" FROM "BankSyncRecord" WHERE "userId"=$1 AND "identity"=$2',
			["owner", "polp:orphan"],
		);
		await sql.executeRaw('UPDATE "Transaction" SET "description"=$2 WHERE "id"=$1', [
			record.localId,
			"Local edit",
		]);
		// What deleting the account does to its entries.
		await sql.executeRaw(
			'UPDATE "Transaction" SET "originFinancialAccountId"=NULL, "destinationFinancialAccountId"=NULL WHERE "id"=$1',
			[record.localId],
		);
		expect(await processRemote(remote("orphan", { amount: -75 }))).toBe("unchanged");
		const [local] = await sql.queryRaw<{
			description: string;
			origin: string | null;
			destination: string | null;
		}>(
			'SELECT "description", "originFinancialAccountId" AS "origin", "destinationFinancialAccountId" AS "destination" FROM "Transaction" WHERE "id"=$1',
			[record.localId],
		);
		expect(local).toEqual({ description: "Local edit", destination: null, origin: "account" });
		const [review] = await sql.queryRaw<{ count: string }>(
			'SELECT count(*)::text AS "count" FROM "BankSyncRecord" WHERE "userId"=$1 AND "identity"=$2 AND "state"<>\'APPLIED\'',
			["owner", "polp:orphan"],
		);
		expect(review.count).toBe("0");
	});
	test("provider enrichment names the store and tags new entries, and only fills blanks of existing ones", async () => {
		const enriched = (id: string, amount: number) =>
			normalizeTransaction(
				{
					accountId: "remote",
					amount,
					categoryRef: "FOOD_AND_DRINK_FAST_FOOD",
					counterpartyName: "KFC",
					date: "2026-03-11",
					description: `IFD*${id}`,
					id,
					provider: "POLP",
				},
				false,
				[],
				"BR",
			);
		expect(await processRemote(enriched("enriched-new", -37.11))).toBe("imported");
		const [created] = await sql.queryRaw<{ id: string; storeName: string | null; tags: string[] }>(
			`SELECT t."id", t."storeName", COALESCE((SELECT array_agg(a."tag") FROM "TagAssignment" a WHERE a."entityId"=t."id"), '{}') AS "tags" FROM "Transaction" t JOIN "BankSyncRecord" r ON r."localId"=t."id" WHERE r."identity"='polp:enriched-new'`,
		);
		expect(created).toMatchObject({ storeName: "KFC", tags: ["Alimentação"] });

		// A record stored before enrichment existed, on an entry the user edited and tagged by hand.
		const legacy = { ...enriched("enriched-legacy", -41.22), storeName: null, tags: [] as string[] };
		expect(await processRemote(legacy)).toBe("imported");
		const [{ localId }] = await sql.queryRaw<{ localId: string }>(
			`SELECT "localId" FROM "BankSyncRecord" WHERE "identity"='polp:enriched-legacy'`,
		);
		await sql.executeRaw('UPDATE "Transaction" SET "description"=$2 WHERE "id"=$1', [localId, "Almoço"]);
		await sql.executeRaw(
			`INSERT INTO "TagAssignment" ("id","userId","tag","entityType","entityId") VALUES ('manual-tag','owner','Trabalho','TRANSACTION',$1)`,
			[localId],
		);
		expect(await processRemote(enriched("enriched-legacy", -41.22))).toBe("unchanged");
		const [kept] = await sql.queryRaw<{ description: string; storeName: string | null; tags: string[] }>(
			`SELECT t."description", t."storeName", COALESCE((SELECT array_agg(a."tag") FROM "TagAssignment" a WHERE a."entityId"=t."id"), '{}') AS "tags" FROM "Transaction" t WHERE t."id"=$1`,
			[localId],
		);
		expect(kept).toEqual({ description: "Almoço", storeName: "KFC", tags: ["Trabalho"] });
		const reviews = await sql.queryRaw<{ id: string }>(
			`SELECT "id" FROM "BankSyncRecord" WHERE "identity"='polp:enriched-legacy' AND "state"='REVIEW'`,
		);
		expect(reviews).toHaveLength(0);
	});
	test("PDF pending exact matches link and multiple candidates stay in review", async () => {
		await sql.executeRaw(`INSERT INTO "TransactionImport" ("id","userId","financialAccountId","provider","fileName") VALUES ('pdf','owner','account','NUBANK','PDF');
   INSERT INTO "TransactionImportItem" ("id","transactionImportId","amount","date","description","type","originFinancialAccountId") VALUES ('pdf-item','pdf',45,'2026-02-01','PDF market','EXPENSE','account');`);
		expect(
			await processRemote(
				remote("pdf", { amount: -45, date: "2026-02-01", description: "PDF market" }),
			),
		).toBe("linked");
		await sql.executeRaw(
			`INSERT INTO "Transaction" ("userId","amount","date","description","type","originFinancialAccountId") VALUES ('owner',45,'2026-02-01','PDF market','EXPENSE','account'),('owner',45,'2026-02-01','PDF market','EXPENSE','account');`,
		);
		expect(
			await processRemote(
				remote("ambiguous", { amount: -45, date: "2026-02-01", description: "PDF market" }),
			),
		).toBe("pending");
	});
	test("pending transactions wait for confirmation and discarded records are collected again", async () => {
		expect(await processRemote(remote("waiting", { date: "2026-03-02", pending: true }))).toBe("pending");
		expect(await processRemote(remote("waiting", { date: "2026-03-02", pending: false }))).toBe(
			"imported",
		);
		const { settleExternalReview } = await import("../application/review-tracking");
		const [review] = await sql.queryRaw<{ reviewItemId: string }>(
			'SELECT "reviewItemId" FROM "BankSyncRecord" WHERE "identity"=$1',
			["polp:ambiguous"],
		);
		await settleExternalReview(review.reviewItemId);
		expect(
			await sql.queryRaw('SELECT 1 FROM "BankSyncRecord" WHERE "identity"=$1', ["polp:ambiguous"]),
		).toHaveLength(0);
		expect(
			await processRemote(
				remote("ambiguous", { amount: -45, date: "2026-02-01", description: "PDF market" }),
			),
		).toBe("pending");
	});
	test("batch discard settles only selected external reviews", async () => {
		const { discardExternalReviews } = await import("../application/review-tracking");
		await processRemote(
			remote("batch-a", { amount: -45, date: "2026-02-01", description: "PDF market" }),
		);
		await processRemote(
			remote("batch-b", { amount: -45, date: "2026-02-01", description: "PDF market" }),
		);
		const rows = await sql.queryRaw<{ identity: string; reviewItemId: string }>(
			`SELECT "identity", "reviewItemId" FROM "BankSyncRecord" WHERE "identity"=ANY($1::text[]) ORDER BY "identity"`,
			[["polp:batch-a", "polp:batch-b"]],
		);
		expect(rows).toHaveLength(2);
		expect(rows.every(row => Boolean(row.reviewItemId))).toBeTrue();
		await discardExternalReviews([rows[0]!.reviewItemId, rows[0]!.reviewItemId, "missing"]);
		const states = await sql.queryRaw<{
			identity: string;
			state: string;
			reviewItemId: string | null;
			appliedSnapshot: unknown;
		}>(
			`SELECT "identity", "state", "reviewItemId", "appliedSnapshot" FROM "BankSyncRecord" WHERE "identity"=ANY($1::text[]) ORDER BY "identity"`,
			[["polp:batch-a", "polp:batch-b"]],
		);
		expect(states).toHaveLength(1);
		expect(states[0]).toMatchObject({ identity: "polp:batch-b", reviewItemId: rows[1]!.reviewItemId });
		expect(
			await processRemote(
				remote("batch-a", { amount: -45, date: "2026-02-01", description: "PDF market" }),
			),
		).toBe("pending");
	});
	test("forgetting a record rewinds the checkpoint only back to its bank date", async () => {
		const { discardExternalReviews } = await import("../application/review-tracking");
		await processRemote(remote("rewind", { amount: -45, date: "2026-02-01", description: "PDF market" }));
		const [row] = await sql.queryRaw<{ reviewItemId: string }>(
			'SELECT "reviewItemId" FROM "BankSyncRecord" WHERE "identity"=$1',
			["polp:rewind"],
		);
		const checkpoint = async () =>
			(
				await sql.queryRaw<{ syncedThrough: Date | null }>(
					`SELECT "syncedThrough" FROM "BankSyncBinding" WHERE "id"='binding'`,
				)
			)[0]!.syncedThrough;
		await sql.executeRaw(`UPDATE "BankSyncBinding" SET "syncedThrough"='2026-06-01T00:00:00Z'`);
		await discardExternalReviews([row!.reviewItemId]);
		expect((await checkpoint())!.toISOString().slice(0, 10)).toBe("2026-02-01");
		await processRemote(remote("rewind", { amount: -45, date: "2026-02-01", description: "PDF market" }));
		const [again] = await sql.queryRaw<{ reviewItemId: string }>(
			'SELECT "reviewItemId" FROM "BankSyncRecord" WHERE "identity"=$1',
			["polp:rewind"],
		);
		await sql.executeRaw(`UPDATE "BankSyncBinding" SET "syncedThrough"='2026-01-01T00:00:00Z'`);
		await discardExternalReviews([again!.reviewItemId]);
		expect((await checkpoint())!.toISOString().slice(0, 10)).toBe("2026-01-01");
		await sql.executeRaw(`UPDATE "BankSyncBinding" SET "syncedThrough"=NULL`);
	});
	test("persistent user lock coalesces starts and respects interval", async () => {
		const starts = await Promise.all([startSync("owner", true), startSync("owner", true)]);
		expect(starts[0].runId).toBe(starts[1].runId);
		expect(starts[0].runId).not.toBeNull();
		await sql.executeRaw(`UPDATE "BankSyncRun" SET "status"='COMPLETED' WHERE "id"=$1`, [
			starts[0].runId,
		]);
		expect((await startSync("owner")).runId).toBeNull();
	});
	test("successive card installments share a purchase and retain imported amounts", async () => {
		await sql.executeRaw(`WITH inserted_accounts AS (INSERT INTO "FinancialAccount" ("id","userId","type") VALUES ('card-account','owner','CREDIT_CARD') RETURNING "id") INSERT INTO "FinancialAccountAsset" ("financialAccountId","assetCode","balance") VALUES ('card-account','BRL',0);
   INSERT INTO "CreditCard" ("id","financialAccountId","creditLimit","dueDay","statementDay") VALUES ('card','card-account',1000,10,1);`);
		const cardBinding = {
			...binding,
			creditCardId: "card",
			financialAccountId: null,
			remoteAccountId: "remote-card",
		};
		const purchase = (number: number) =>
			normalizeTransaction(
				{
					accountId: "remote-card",
					amount: 50,
					billId: `bill-${number}`,
					date: "2026-01-15",
					description: "Parcelada",
					id: `installment-${number}`,
					installmentNumber: number,
					provider: "POLP",
					purchaseDate: "2026-01-15",
					totalAmount: 100,
					totalInstallments: 2,
				},
				true,
				[
					{
						closingDate: `2026-0${number + 1}-01`,
						dueDate: `2026-0${number + 1}-10`,
						id: `bill-${number}`,
					},
				],
			);
		expect(await processRemote(purchase(1), cardBinding)).toBe("imported");
		expect(await processRemote(purchase(2), cardBinding)).toBe("linked");
		expect(await processRemote(purchase(2), cardBinding)).toBe("unchanged");
		expect(
			await processRemote(
				{ ...purchase(2), dueDate: "2026-04-10", statementDate: "2026-04-01" },
				cardBinding,
			),
		).toBe("imported");
		const [calendar] = await sql.queryRaw<{ dueDate: string }>(
			`SELECT s."dueDate"::text FROM "CreditInstallmentRecord" i JOIN "CreditCardStatement" s ON s."id"=i."statementId" WHERE i."number"=2`,
		);
		expect(calendar.dueDate).toBe("2026-04-10");
		const purchases = await sql.queryRaw('SELECT * FROM "CreditPurchaseRecord"');
		expect(purchases).toHaveLength(1);
		const installments = await sql.queryRaw<{ amount: number; hasImportedAmount: boolean }>(
			'SELECT "amount","hasImportedAmount" FROM "CreditInstallmentRecord" ORDER BY "number"',
		);
		expect(installments).toEqual([
			{ amount: 50, hasImportedAmount: true },
			{ amount: 50, hasImportedAmount: true },
		]);
		expect(
			await processRemote(
				normalizeTransaction(
					{
						accountId: "remote-card",
						amount: 50,
						date: "2026-01-15",
						description: "Dados incompletos",
						id: "incomplete",
						installmentNumber: 1,
						provider: "POLP",
						totalInstallments: 2,
					},
					true,
				),
				cardBinding,
			),
		).toBe("pending");
	});
	test("editing the card's due day never sends installments already in the book back to review", async () => {
		await sql.executeRaw(`WITH inserted_accounts AS (INSERT INTO "FinancialAccount" ("id","userId","type") VALUES ('forecast-account','owner','CREDIT_CARD') RETURNING "id") INSERT INTO "FinancialAccountAsset" ("financialAccountId","assetCode","balance") VALUES ('forecast-account','BRL',0);
   INSERT INTO "CreditCard" ("id","financialAccountId","creditLimit","dueDay","statementDay") VALUES ('forecast-card','forecast-account',1000,5,28);`);
		const cardBinding = {
			...binding,
			creditCardId: "forecast-card",
			financialAccountId: null,
			remoteAccountId: "remote-forecast",
		};
		// Installments the bank lists without a bill: their statement comes from the card's rules.
		const installment = (number: number, dueDay: string, changes = {}) => ({
			...normalizeTransaction(
				{
					accountId: "remote-forecast",
					amount: 50,
					date: "2026-01-15",
					description: number === 1 ? "Loja" : "LOJA BR",
					id: `forecast-${number}`,
					installmentNumber: number,
					provider: "POLP",
					purchaseDate: "2026-01-15",
					totalAmount: 100,
					totalInstallments: 2,
				},
				true,
			),
			dueDate: `2026-0${number + 1}-${dueDay}`,
			incomplete: [],
			statementDate: `2026-0${number}-28`,
			...changes,
		});
		expect(await processRemote(installment(1, "05"), cardBinding)).toBe("imported");
		expect(await processRemote(installment(2, "05"), cardBinding)).toBe("linked");
		// What the edit does to the purchase: it no longer equals what the sync had applied.
		await sql.executeRaw(
			`UPDATE "CreditInstallmentPlan" SET "dueDate"="dueDate"+2, "updatedAt"=now() WHERE "purchaseId" IN (SELECT "id" FROM "CreditPurchaseRecord" WHERE "creditCardId"='forecast-card')`,
		);
		for (const number of [1, 2])
			expect(await processRemote(installment(number, "07"), cardBinding)).toBe("unchanged");
		const records = await sql.queryRaw<{ reviewItemId: string | null; state: string }>(
			`SELECT "reviewItemId","state" FROM "BankSyncRecord" WHERE "remoteAccountId"='remote-forecast'`,
		);
		expect(records).toEqual([
			{ reviewItemId: null, state: "APPLIED" },
			{ reviewItemId: null, state: "APPLIED" },
		]);
		// A value the bank changed on the edited purchase is still the user's to review.
		expect(await processRemote(installment(2, "07", { amount: 60 }), cardBinding)).toBe("pending");
		await sql.executeRaw(`DELETE FROM "CreditCardImport" WHERE "creditCardId"='forecast-card'`);
		await sql.executeRaw(`DELETE FROM "BankSyncRecord" WHERE "remoteAccountId"='remote-forecast'`);
		await sql.executeRaw(`DELETE FROM "FinancialAccount" WHERE "id"='forecast-account'`);
	});
	test("closed bills record the bank's statement total and open ones do not", async () => {
		await sql.executeRaw(`WITH inserted_accounts AS (INSERT INTO "FinancialAccount" ("id","userId","type") VALUES ('total-account','owner','CREDIT_CARD') RETURNING "id") INSERT INTO "FinancialAccountAsset" ("financialAccountId","assetCode","balance") VALUES ('total-account','BRL',0);
   INSERT INTO "CreditCard" ("id","financialAccountId","creditLimit","dueDay","statementDay") VALUES ('total-card','total-account',1000,10,1);`);
		const bills = [
			{ closingDate: "2020-01-01", dueDate: "2020-01-10", id: "closed", totalAmount: 321.45 },
			{ closingDate: "2999-01-01", dueDate: "2999-01-10", id: "open", totalAmount: 99 },
		];
		expect(await applyClosedBillTotals("owner", "total-card", bills)).toBe(true);
		expect(await applyClosedBillTotals("owner", "total-card", bills)).toBe(false);
		const statements = await sql.queryRaw<{ manualTotalAmount: string; statementDate: string }>(
			`SELECT "statementDate"::text AS "statementDate","manualTotalAmount"::text AS "manualTotalAmount" FROM "CreditCardStatement" WHERE "creditCardId"='total-card'`,
		);
		expect(statements).toEqual([{ manualTotalAmount: "321.450000", statementDate: "2020-01-01" }]);
	});
	test("a closed bill total net of a listed refund does not discount it twice", async () => {
		await sql.executeRaw(`WITH inserted_accounts AS (INSERT INTO "FinancialAccount" ("id","userId","type") VALUES ('net-account','owner','CREDIT_CARD') RETURNING "id") INSERT INTO "FinancialAccountAsset" ("financialAccountId","assetCode","balance") SELECT "id",'BRL',0 FROM inserted_accounts;
   INSERT INTO "CreditCard" ("id","financialAccountId","creditLimit","dueDay","statementDay") VALUES ('net-card','net-account',5000,4,27);`);
		const { mutateCreditBook, loadCreditBook } =
			await import("~/modules/creditCards/application/normalized-credit-book");
		const { ensureBookStatement, newBookPurchase, replayCreditBook } =
			await import("@zaimu/finance/credit-book");
		const dates = { dueDate: "2020-02-04", statementDate: "2020-01-27" };
		await mutateCreditBook("owner", "net-card", book => {
			const purchase = newBookPurchase(book, {
				description: "Compra",
				installments: 1,
				purchaseDate: "2020-01-10",
				totalAmount: 1006.18,
			});
			book.refunds.push({
				amountCents: 2877,
				cancellationEligible: false,
				createdAt: new Date().toISOString(),
				creditDate: "2020-01-24",
				creditStatementId: ensureBookStatement(book, dates.statementDate, dates).id,
				deletedAt: null,
				id: "net-refund",
				policy: "KEEP_INSTALLMENTS",
				purchaseId: purchase.id,
				updatedAt: new Date().toISOString(),
			});
		});
		const read = async () => {
			const book = await sql.withRawTransaction(query => loadCreditBook(query, "owner", "net-card"));
			return replayCreditBook(book, "2020-01-28").statements.find(
				item => item.statementDate === dates.statementDate,
			);
		};
		const bill = (totalAmount: number) => [
			{ closingDate: dates.statementDate, dueDate: dates.dueDate, id: "net", totalAmount },
		];
		// Everything explained: no override is kept and repeated syncs change nothing.
		expect(await applyClosedBillTotals("owner", "net-card", bill(977.41))).toBe(false);
		expect(await read()).toMatchObject({ invoiceAmount: 977.41, manualTotalAmount: null });
		// Something still missing locally: the bank's total stands as is.
		expect(await applyClosedBillTotals("owner", "net-card", bill(990))).toBe(true);
		expect(await read()).toMatchObject({
			balanceAmount: 990,
			invoiceAmount: 990,
			manualTotalAmount: 990,
		});
	});
	test("failed execution resumes confirmed effects without duplication", async () => {
		const input = remote("rollback", { amount: -67, date: "2026-04-01" });
		await expect(
			sql.withRawTransaction(async () => {
				await processRecord("owner", binding, input);
				throw new Error("simulated interruption");
			}),
		).rejects.toThrow("simulated interruption");
		expect(await processRemote(input)).toBe("imported");
		expect(await processRemote(input)).toBe("unchanged");
	});
	test("worker isolates failed connections and resumes expired leases", async () => {
		await sql.executeRaw(
			`INSERT INTO "BankSyncConnection" ("id","userId","provider","externalId","bankName","status","remoteAccounts") VALUES ('connection-two','owner','POLP','item-two','Second bank','AUTHORISED','[]'); INSERT INTO "BankSyncBinding" ("id","connectionId","remoteAccountId","financialAccountId") VALUES ('binding-two','connection-two','remote-two','account');`,
		);
		await sql.executeRaw(`UPDATE "BankSyncConnection" SET "status"='AUTHORISED' WHERE "id"='connection'`);
		const previousFetch = globalThis.fetch;
		let failFirst = true;
		globalThis.fetch = polpMock(request => {
			const accountId = request.path.match(/^\/accounts\/([^/]+)\/transactions$/)?.[1];
			if (!accountId) return null;
			if (accountId === "remote" && failFirst) return new Response(null, { status: 429 });
			return Response.json({
				data: [accountTransaction(accountId, accountId === "remote" ? "21.00" : "32.00")],
				meta: {},
			});
		});
		try {
			const { handleBankSyncSync, recoverBankSyncRuns, syncStatus } =
				await import("../application/sync");
			const first = await startSync("owner", true);
			const queued = await syncStatus("owner", first.runId!);
			expect(queued.run?.status).toBe("QUEUED");
			expect(queued.run?.errors).toEqual([]);
			await handleBankSyncSync(syncEvent(first.runId!));
			const result = await syncStatus("owner", first.runId!);
			expect(result.run?.status).toBe("PARTIAL");
			expect(result.run?.imported).toBe(1);
			expect(result.run?.errors[0].message).toContain("Limite de consultas");
			failFirst = false;
			const second = await startSync("owner", true);
			await sql.executeRaw(
				`UPDATE "BankSyncRun" SET "status"='RUNNING', "lockedUntil"=now()-interval '1 minute', "workerToken"='abandoned' WHERE "id"=$1`,
				[second.runId],
			);
			await recoverBankSyncRuns();
			await handleBankSyncSync(syncEvent(second.runId!));
			await handleBankSyncSync(syncEvent(second.runId!));
			expect((await syncStatus("owner", second.runId!)).run?.status).toBe("COMPLETED");
			expect(
				await sql.queryRaw(`SELECT * FROM "Transaction" WHERE "description" LIKE 'Worker %'`),
			).toHaveLength(2);
		} finally {
			globalThis.fetch = previousFetch;
		}
	}, 120000);
	test("manual searches read only what changed since the last complete read, unless asked for everything", async () => {
		await sql.executeRaw(`UPDATE "BankSyncBinding" SET "syncedThrough"=NULL`);
		const previousFetch = globalThis.fetch;
		const windows: Array<string | null> = [];
		let failing = false;
		globalThis.fetch = polpMock(request => {
			const accountId = request.path.match(/^\/accounts\/([^/]+)\/transactions$/)?.[1];
			if (!accountId) return null;
			if (accountId === "remote")
				windows.push(new URLSearchParams(request.search).get("fromUpdatedAt"));
			if (failing) return new Response(null, { status: 429 });
			return Response.json({ data: [], meta: {} });
		});
		try {
			const { handleBankSyncSync } = await import("../application/sync");
			const run = async (full: boolean) => {
				const started = await startSync("owner", true, full);
				await handleBankSyncSync(syncEvent(started.runId!));
				return started.runId!;
			};
			await run(false);
			expect(windows).toEqual([null]);
			const [checkpoint] = await sql.queryRaw<{ syncedThrough: Date | null }>(
				`SELECT "syncedThrough" FROM "BankSyncBinding" WHERE "id"='binding'`,
			);
			expect(checkpoint.syncedThrough).not.toBeNull();
			await run(false);
			expect(windows[1]).toBe(new Date(checkpoint.syncedThrough!.getTime() - 86_400_000).toISOString());
			await run(true);
			expect(windows[2]).toBeNull();
			// A failed read keeps the previous checkpoint, so the next search covers the same changes again.
			const [before] = await sql.queryRaw<{ syncedThrough: Date }>(
				`SELECT "syncedThrough" FROM "BankSyncBinding" WHERE "id"='binding'`,
			);
			failing = true;
			await run(false);
			const [after] = await sql.queryRaw<{ syncedThrough: Date }>(
				`SELECT "syncedThrough" FROM "BankSyncBinding" WHERE "id"='binding'`,
			);
			expect(after.syncedThrough.getTime()).toBe(before.syncedThrough.getTime());
		} finally {
			globalThis.fetch = previousFetch;
		}
	}, 120000);
	test("a canceled search stops without a result, keeps its checkpoint and frees a full one", async () => {
		await sql.executeRaw(`UPDATE "BankSyncBinding" SET "syncedThrough"=NULL`);
		const { cancelSync } = await import("../application/cancel-sync");
		const { handleBankSyncSync, syncStatus } = await import("../application/sync");
		const statusOf = async (runId: string) => (await syncStatus("owner", runId)).run;
		const previousFetch = globalThis.fetch;
		let onRead: (() => Promise<unknown>) | null = null;
		let reads = 0;
		const respond = polpMock(request => {
			const accountId = request.path.match(/^\/accounts\/([^/]+)\/transactions$/)?.[1];
			if (!accountId) return null;
			reads++;
			return Response.json({
				data: accountId === "remote" ? [accountTransaction("canceled", "8.00")] : [],
				meta: {},
			});
		});
		globalThis.fetch = (async (...args: Parameters<typeof fetch>) => {
			const response = await respond(...args);
			if (reads && onRead) {
				const cancel = onRead;
				onRead = null;
				await cancel();
			}
			return response;
		}) as unknown as typeof fetch;
		const imported = () =>
			sql.queryRaw(`SELECT 1 FROM "Transaction" WHERE "description"='Worker canceled'`);
		try {
			expect(await cancelSync("owner")).toEqual({ success: false });

			const queued = (await startSync("owner", true)).runId!;
			expect(await cancelSync("other")).toEqual({ success: false });
			expect(await cancelSync("owner")).toEqual({ success: true });
			await handleBankSyncSync(syncEvent(queued));
			expect(await statusOf(queued)).toMatchObject({ processed: 0, status: "CANCELED" });
			expect(reads).toBe(0);

			// Canceled while the bank answers: the page already requested is not imported.
			const running = (await startSync("owner", true)).runId!;
			onRead = () => cancelSync("owner");
			await handleBankSyncSync(syncEvent(running));
			expect(await statusOf(running)).toMatchObject({ errors: [], processed: 0, status: "CANCELED" });
			expect(reads).toBe(1);
			expect(await imported()).toHaveLength(0);
			expect(
				await sql.queryRaw(`SELECT 1 FROM "BankSyncBinding" WHERE "syncedThrough" IS NOT NULL`),
			).toHaveLength(0);

			const full = (await startSync("owner", true, true)).runId!;
			expect(full).not.toBe(running);
			await handleBankSyncSync(syncEvent(full));
			expect(await statusOf(full)).toMatchObject({ status: "COMPLETED" });
			expect(await imported()).toHaveLength(1);
		} finally {
			globalThis.fetch = previousFetch;
		}
	}, 120000);
	test("runs push their progress, final status and what they changed to the owner after committing", async () => {
		await sql.executeRaw(`UPDATE "BankSyncBinding" SET "syncedThrough"=NULL`);
		const { userEventBus } = await import("~/shared/infra/realtime");
		const { handleBankSyncSync } = await import("../application/sync");
		const { handleBankSyncSignal } = await import("../application/signals");
		const { findProvider } = await import("../infra/providers");
		const messages: import("~/shared/infra/realtime").RealtimeMessage[] = [];
		const unsubscribe = await userEventBus.subscribe("owner", message => messages.push(message));
		const waitFor = async (predicate: (message: (typeof messages)[number]) => boolean) => {
			for (let attempt = 0; attempt < 100; attempt++) {
				const found = messages.find(predicate);
				if (found) return found;
				await Bun.sleep(50);
			}
			throw new Error("Realtime message not received");
		};
		const previousFetch = globalThis.fetch;
		globalThis.fetch = polpMock(request => {
			const accountId = request.path.match(/^\/accounts\/([^/]+)\/transactions$/)?.[1];
			if (!accountId) return null;
			return Response.json({
				data: accountId === "remote" ? [accountTransaction("pushed", "7.00")] : [],
				meta: {},
			});
		});
		try {
			const run = async () => {
				const { runId } = await startSync("owner", true);
				await handleBankSyncSync(syncEvent(runId!));
				const finished = await waitFor(
					message =>
						message.aggregateType === "bankSyncRun" &&
						message.aggregateId === runId &&
						message.eventType === "finished",
				);
				return { finished, runId: runId! };
			};
			const first = await run();
			const started = messages.find(
				message => message.aggregateId === first.runId && message.eventType === "progress",
			);
			expect(started?.payload).toMatchObject({ run: { id: first.runId, status: "RUNNING" } });
			const payload = first.finished.payload as {
				scoped: boolean;
				status: { run: { id: string; status: string; imported: number } };
				touched: string[];
			};
			expect(payload.scoped).toBe(false);
			expect(payload.status.run).toMatchObject({ id: first.runId, imported: 1, status: "COMPLETED" });
			expect(payload.touched).toEqual(["ledger"]);
			// Committed before the push: a client refetching on it reads the new entry.
			expect(
				await sql.queryRaw(`SELECT 1 FROM "Transaction" WHERE "description"='Worker pushed'`),
			).toHaveLength(1);
			// Nothing new: the finish push names nothing to refetch.
			const second = await run();
			expect((second.finished.payload as { touched: string[] }).touched).toEqual([]);
			// A consent webhook pushes the refreshed connection so an open screen stops waiting on its poll.
			const consent = findProvider("POLP")!.parseWebhook({
				event: "consents",
				resource: "consents",
				resource_id: "item",
			})!;
			await handleBankSyncSignal(createSignalEvent(consent));
			expect(await waitFor(message => message.aggregateType === "bankSyncConnection")).toMatchObject({
				aggregateId: "connection",
				eventType: "updated",
				payload: { status: "AUTHORISED" },
			});
		} finally {
			unsubscribe();
			globalThis.fetch = previousFetch;
		}
	}, 120000);
	test("bank bill payments require a card and known payments retain their link on correction", async () => {
		const input = remote("bill-payment", {
			category: "PAYMENT",
			date: "2026-06-05",
			description: "Pagamento da fatura",
		});
		expect(await processRemote(input)).toBe("pending");
		const [record] = await sql.queryRaw<{ reviewItemId: string }>(
			`SELECT "reviewItemId" FROM "BankSyncRecord" WHERE "identity"='polp:bill-payment'`,
		);
		const [item] = await sql.queryRaw<
			import("../../transaction-imports/application/import-service").ImportItemToApprove &
				Record<string, unknown>
		>(`SELECT * FROM "TransactionImportItem" WHERE "id"=$1`, [record.reviewItemId]);
		const { prepareImportItem } = await import("../../transaction-imports/application/import-service");
		await expect(prepareImportItem(item, "owner")).rejects.toThrow("Selecione o cartão");
		await expect(prepareImportItem({ ...item, paymentCreditCardId: "card" }, "owner")).resolves.toEqual(
			[],
		);
		await sql.executeRaw(
			`INSERT INTO "Transaction" ("id","userId","amount","date","description","type","originFinancialAccountId","paymentCreditCardId") VALUES ('known-payment','owner',81,'2026-06-06','Pagamento de fatura','EXPENSE','account','card')`,
		);
		const known = remote("known-payment", {
			amount: -81,
			category: "PAYMENT",
			date: "2026-06-06",
			description: "Pagamento de fatura",
		});
		expect(await processRemote(known)).toBe("linked");
		expect(await processRemote({ ...known, amount: -82 })).toBe("imported");
		const [payment] = await sql.queryRaw<{ amount: number; paymentCreditCardId: string }>(
			`SELECT "amount","paymentCreditCardId" FROM "Transaction" WHERE "id"='known-payment'`,
		);
		expect(payment).toEqual({ amount: 82, paymentCreditCardId: "card" });
	});
	test("untouched reviews follow corrections but draft edits are preserved", async () => {
		await sql.executeRaw(
			`INSERT INTO "CurrencyRateSnapshot" ("date","baseCurrency","rates") VALUES ('2026-07-01','USD','{"BRL":5}'),('2026-07-01','BRL','{"USD":0.2}')`,
		);
		const input = remote("review-update", {
			currencyCode: "USD",
			date: "2026-07-01",
			description: "Review change",
		});
		expect(await processRemote(input)).toBe("pending");
		expect(await processRemote({ ...input, amount: -111 })).toBe("unchanged");
		const [record] = await sql.queryRaw<{ reviewItemId: string }>(
			`SELECT "reviewItemId" FROM "BankSyncRecord" WHERE "identity"='polp:review-update'`,
		);
		expect(
			(
				await sql.queryRaw<{ amount: number }>(
					`SELECT "amount" FROM "TransactionImportItem" WHERE "id"=$1`,
					[record.reviewItemId],
				)
			)[0].amount,
		).toBe(555);
		await sql.executeRaw(`UPDATE "TransactionImportItem" SET "description"='Draft edit' WHERE "id"=$1`, [
			record.reviewItemId,
		]);
		await processRemote({ ...input, amount: -112 });
		expect(
			(
				await sql.queryRaw<{ amount: number }>(
					`SELECT "amount" FROM "TransactionImportItem" WHERE "id"=$1`,
					[record.reviewItemId],
				)
			)[0].amount,
		).toBe(555);
	});
	test("pocket movements become a suggested transfer to the savings account of the same name", async () => {
		await sql.executeRaw(
			`WITH inserted AS (INSERT INTO "FinancialAccount" ("id","userId","type","name") VALUES ('pocket-faturas','owner','SAVINGS','Faturas'),('pocket-other','other','SAVINGS','Reserva') RETURNING "id") INSERT INTO "FinancialAccountAsset" ("financialAccountId","assetCode","balance") SELECT "id",'BRL',0 FROM inserted`,
		);
		const reserve = remote("pocket-reserve", {
			amount: -3027.34,
			date: "2026-12-19",
			description: "Dinheiro reservado faturas",
		});
		expect(await processRemote(reserve)).toBe("pending");
		const draft = async (identity: string) =>
			(
				await sql.queryRaw<{
					amount: number;
					description: string | null;
					destinationFinancialAccountId: string | null;
					originFinancialAccountId: string | null;
					type: string;
				}>(
					`SELECT i."amount", i."description", i."destinationFinancialAccountId", i."originFinancialAccountId", i."type" FROM "BankSyncRecord" r JOIN "TransactionImportItem" i ON i."id"=r."reviewItemId" WHERE r."identity"=$1`,
					[identity],
				)
			)[0];
		expect(await draft("polp:pocket-reserve")).toMatchObject({
			description: null,
			destinationFinancialAccountId: "pocket-faturas",
			originFinancialAccountId: "account",
			type: "TRANSFER",
		});
		// The draft is not ambiguous to settle: it stays a transfer, and an untouched one still follows bank corrections.
		expect(await processRemote(reserve)).toBe("unchanged");
		expect(await processRemote({ ...reserve, amount: -3000 })).toBe("unchanged");
		expect(await draft("polp:pocket-reserve")).toMatchObject({
			amount: 3000,
			destinationFinancialAccountId: "pocket-faturas",
			originFinancialAccountId: "account",
			type: "TRANSFER",
		});
		expect(
			await processRemote(
				remote("pocket-withdraw", {
					amount: 169.56,
					date: "2026-11-01",
					description: "Dinheiro retirado Faturas",
				}),
			),
		).toBe("pending");
		expect(await draft("polp:pocket-withdraw")).toMatchObject({
			destinationFinancialAccountId: "account",
			originFinancialAccountId: "pocket-faturas",
			type: "TRANSFER",
		});
		// Without a savings account of that name one is created at the same institution; another user's never counts.
		const created = async (name: string) =>
			sql.queryRaw<{ id: string; institutionId: string | null; type: string }>(
				`SELECT "id","institutionId","type" FROM "FinancialAccount" WHERE "userId"='owner' AND "name"=$1`,
				[name],
			);
		expect(await created("Viagem")).toHaveLength(0);
		expect(
			await processRemote(
				remote("pocket-new", {
					amount: -10,
					date: "2026-12-20",
					description: "Dinheiro reservado Viagem",
				}),
			),
		).toBe("pending");
		const [trip] = await created("Viagem");
		expect(trip).toMatchObject({ institutionId: null, type: "SAVINGS" });
		expect(await draft("polp:pocket-new")).toMatchObject({
			destinationFinancialAccountId: trip!.id,
			originFinancialAccountId: "account",
			type: "TRANSFER",
		});
		expect(
			await sql.queryRaw(
				`SELECT 1 FROM "FinancialAccountAsset" WHERE "financialAccountId"=$1 AND "assetCode"='BRL'`,
				[trip!.id],
			),
		).toHaveLength(1);
		expect(
			await processRemote(
				remote("pocket-foreign", {
					amount: -10,
					date: "2026-12-20",
					description: "Dinheiro reservado Reserva",
				}),
			),
		).toBe("pending");
		expect(await created("Reserva")).toHaveLength(1);
	});
	test("linking an account that never moved declares the bank's currency on it", async () => {
		await sql.executeRaw(
			`INSERT INTO "FinancialAccount" ("id","userId","type","countryCode") VALUES ('fresh-account','owner','CHECKING','BR');
   INSERT INTO "BankSyncConnection" ("id","userId","provider","externalId","bankName","status","remoteAccounts") VALUES ('fresh-connection','owner','POLP','fresh-item','Bank','AUTHORISED','[{"id":"fresh-remote","kind":"BANK","currencyCode":"BRL"}]')`,
		);
		const previousFetch = globalThis.fetch;
		// Saving a link checks the currency against the online catalog.
		globalThis.fetch = (async () =>
			Response.json({ brl: "Brazilian Real", usd: "US Dollar" })) as unknown as typeof fetch;
		try {
			await saveBinding("owner", "fresh-connection", {
				financialAccountId: "fresh-account",
				remoteAccountId: "fresh-remote",
			});
		} finally {
			globalThis.fetch = previousFetch;
		}
		const holdings = await sql.queryRaw<{ assetCode: string }>(
			`SELECT "assetCode" FROM "FinancialAccountAsset" WHERE "financialAccountId"='fresh-account'`,
		);
		expect(holdings).toEqual([{ assetCode: "BRL" }]);
		await sql.executeRaw(`DELETE FROM "BankSyncBinding" WHERE "connectionId"='fresh-connection';
   DELETE FROM "BankSyncConnection" WHERE "id"='fresh-connection'`);
	});
	test("mapping changes preserve history and route corrections to the original destination", async () => {
		const input = remote("mapping-change", { date: "2026-07-02", description: "Mapping change" });
		expect(await processRemote(input)).toBe("imported");
		await sql.executeRaw(
			`WITH inserted_accounts AS (INSERT INTO "FinancialAccount" ("id","userId","type") VALUES ('new-destination','owner','CHECKING') RETURNING "id") INSERT INTO "FinancialAccountAsset" ("financialAccountId","assetCode","balance") VALUES ('new-destination','BRL',0)`,
		);
		const changed = { ...binding, financialAccountId: "new-destination" };
		expect(await processRemote(input, changed)).toBe("unchanged");
		expect(await processRemote({ ...input, amount: -101 }, changed)).toBe("pending");
		const [review] = await sql.queryRaw<{ financialAccountId: string }>(
			`SELECT b."financialAccountId" FROM "BankSyncRecord" r JOIN "TransactionImport" b ON b."id"=r."importId" WHERE r."identity"='polp:mapping-change'`,
		);
		expect(review.financialAccountId).toBe("account");
	});
	test("card financial conflicts become a review without partial purchases", async () => {
		const input = normalizeTransaction(
			{
				accountId: "remote-card",
				amount: 50,
				billId: "old-bill",
				date: "2026-08-20",
				description: "Invalid chronology",
				id: "chronology",
				installmentNumber: 1,
				provider: "POLP",
				purchaseDate: "2026-08-20",
				totalAmount: 100,
				totalInstallments: 2,
			},
			true,
			[{ closingDate: "2026-07-01", dueDate: "2026-07-10", id: "old-bill" }],
		);
		expect(
			await processRemote(input, {
				...binding,
				creditCardId: "card",
				financialAccountId: null,
				remoteAccountId: "remote-card",
			}),
		).toBe("pending");
		expect(
			await sql.queryRaw(
				`SELECT * FROM "CreditPurchaseRecord" WHERE "description"='Invalid chronology'`,
			),
		).toHaveLength(0);
		expect(
			await sql.queryRaw(
				`SELECT * FROM "CreditCardImportItem" WHERE "description"='Invalid chronology'`,
			),
		).toHaveLength(1);
		const [draft] = await sql.queryRaw<{ id: string; importId: string }>(
			`SELECT "id","creditCardImportId" AS "importId" FROM "CreditCardImportItem" WHERE "description"='Invalid chronology'`,
		);
		const { getImportReturn } = await import("~/modules/credit-card-imports/application/import-service");
		const pendencies = async () =>
			(await getImportReturn("owner", draft.importId)).items.find(item => item.id === draft.id)
				?.syncPendencies;
		// Nothing the draft shows explains a financial rule refusing it: it only asks to be checked.
		expect(await pendencies()).toEqual(["CONFIRMATION"]);
		await sql.executeRaw(
			`UPDATE "CreditCardImportItem" SET "metadataMissing"='["calendar"]'::jsonb WHERE "id"=$1`,
			[draft.id],
		);
		expect(await pendencies()).toEqual(["MISSING_CALENDAR"]);
	});
	test("a card purchase matching one unclaimed purchase links to it, whatever the bank calls it", async () => {
		const target = {
			...binding,
			creditCardId: "card",
			financialAccountId: null,
			remoteAccountId: "remote-card",
		};
		const bank = (id: string, description: string) =>
			normalizeTransaction(
				{
					accountId: "remote-card",
					amount: 33,
					billId: "auto-bill",
					date: "2026-10-05",
					description,
					id,
					installmentNumber: 1,
					provider: "POLP",
					purchaseDate: "2026-10-05",
					totalAmount: 33,
					totalInstallments: 1,
				},
				true,
				[{ closingDate: "2026-11-01", dueDate: "2026-11-10", id: "auto-bill" }],
			);
		expect(await processRemote(bank("auto-first", "Loja Antiga"), target)).toBe("imported");
		// The purchase stays on the card, but no bank record holds it any more.
		await sql.executeRaw(
			`UPDATE "BankSyncRecord" SET "state"='DISCARDED' WHERE "identity"='polp:auto-first'`,
		);
		expect(await processRemote(bank("auto-second", "Outro Nome"), target)).toBe("linked");
		expect(
			await sql.queryRaw(`SELECT * FROM "CreditCardImportItem" WHERE "description"='Outro Nome'`),
		).toHaveLength(0);
		// That purchase is now held by a record, so an identical one is a different purchase and needs review.
		expect(await processRemote(bank("auto-third", "Terceiro Nome"), target)).toBe("pending");
		expect(
			await sql.queryRaw(`SELECT * FROM "CreditCardImportItem" WHERE "description"='Terceiro Nome'`),
		).toHaveLength(1);
		// Once the purchase is free again the untouched draft settles itself and links on the next read.
		await sql.executeRaw(
			`UPDATE "BankSyncRecord" SET "state"='DISCARDED' WHERE "identity"='polp:auto-second'`,
		);
		expect(await processRemote(bank("auto-third", "Terceiro Nome"), target)).toBe("linked");
		expect(
			await sql.queryRaw(`SELECT * FROM "CreditCardImportItem" WHERE "description"='Terceiro Nome'`),
		).toHaveLength(0);
	});
	test("a card purchase a day apart links and takes the bank's date, unless one sits on the same day", async () => {
		const target = {
			...binding,
			creditCardId: "card",
			financialAccountId: null,
			remoteAccountId: "remote-card",
		};
		const bank = (id: string, date: string, description: string) =>
			normalizeTransaction(
				{
					accountId: "remote-card",
					amount: 41,
					billId: "shift-bill",
					date,
					description,
					id,
					installmentNumber: 1,
					provider: "POLP",
					purchaseDate: date,
					totalAmount: 41,
					totalInstallments: 1,
				},
				true,
				[{ closingDate: "2026-11-01", dueDate: "2026-11-10", id: "shift-bill" }],
			);
		const free = (identity: string) =>
			sql.executeRaw(`UPDATE "BankSyncRecord" SET "state"='DISCARDED' WHERE "identity"='${identity}'`);
		const dateOf = async (description: string) =>
			(
				await sql.queryRaw<{ purchaseDate: string }>(
					`SELECT to_char("purchaseDate",'YYYY-MM-DD') AS "purchaseDate" FROM "CreditPurchaseRecord" WHERE "description"='${description}'`,
				)
			)[0]?.purchaseDate;
		expect(await processRemote(bank("shift-a", "2026-10-06", "Compra deslocada"), target)).toBe(
			"imported",
		);
		await free("polp:shift-a");
		expect(await processRemote(bank("shift-b", "2026-10-07", "Nome do banco"), target)).toBe("linked");
		expect(await dateOf("Compra deslocada")).toBe("2026-10-07");
		await free("polp:shift-b");
		// A purchase on the same day wins over the one a day apart, which is no candidate at all.
		expect(await processRemote(bank("shift-c", "2026-10-09", "Compra do dia"), target)).toBe("imported");
		await free("polp:shift-c");
		await sql.executeRaw(
			`UPDATE "CreditPurchaseRecord" SET "purchaseDate"='2026-10-08' WHERE "description"='Compra do dia'`,
		);
		expect(await processRemote(bank("shift-d", "2026-10-08", "Nome do banco"), target)).toBe("linked");
		expect(await dateOf("Compra do dia")).toBe("2026-10-08");
		expect(await dateOf("Compra deslocada")).toBe("2026-10-07");
		// Two days apart is a different purchase: it is imported as new and no existing one moves.
		expect(await processRemote(bank("shift-e", "2026-10-12", "Compra distante"), target)).toBe(
			"imported",
		);
	});
	test("a card draft the review reconciled to one purchase links to it without being deleted by hand", async () => {
		const target = {
			...binding,
			creditCardId: "card",
			financialAccountId: null,
			remoteAccountId: "remote-card",
		};
		const bank = (id: string, calendar: boolean, description = "Potteryprincess") =>
			normalizeTransaction(
				{
					accountId: "remote-card",
					amount: 17.69,
					...(calendar ? { billId: "rec-bill" } : {}),
					date: "2026-10-08",
					description,
					id,
					installmentNumber: 1,
					provider: "POLP",
					purchaseDate: "2026-10-08",
					totalAmount: 17.69,
					totalInstallments: 1,
				},
				true,
				calendar ? [{ closingDate: "2026-11-01", dueDate: "2026-11-10", id: "rec-bill" }] : [],
			);
		expect(await processRemote(bank("rec-seed", true, "Compra digitada"), target)).toBe("imported");
		const [seed] = await sql.queryRaw<{ localId: string }>(
			`SELECT "localId" FROM "BankSyncRecord" WHERE "identity"='polp:rec-seed'`,
		);
		// Held by another record, the purchase is not a safe match, so the bank's record waits in review.
		expect(await processRemote(bank("rec-draft", false), target)).toBe("pending");
		// The purchase was typed by hand (no bank-confirmed amount) and the other record let go of it.
		await sql.executeRaw(
			`UPDATE "BankSyncRecord" SET "state"='DISCARDED' WHERE "identity"='polp:rec-seed'; UPDATE "CreditInstallmentRecord" SET "hasImportedAmount"=false WHERE "purchaseId"='${seed.localId}'`,
		);
		const [draft] = await sql.queryRaw<{ id: string }>(
			`SELECT "id" FROM "CreditCardImportItem" WHERE "description"='Potteryprincess'`,
		);
		// What opening the review does: match the draft to the purchase and copy the purchase's tags into it.
		await sql.executeRaw(
			`UPDATE "CreditCardImportItem" SET "reconciledCreditPurchaseId"='${seed.localId}', "storeName"='Loja do usuário' WHERE "id"='${draft.id}'; INSERT INTO "TagAssignment" ("id","userId","tag","entityType","entityId") VALUES ('rec-tag','owner','Etiqueta da compra','CREDIT_CARD_IMPORT_ITEM','${draft.id}')`,
		);
		expect(await processRemote(bank("rec-draft", false), target)).toBe("linked");
		expect(
			await sql.queryRaw(`SELECT * FROM "CreditCardImportItem" WHERE "description"='Potteryprincess'`),
		).toHaveLength(0);
		const [bound] = await sql.queryRaw<{ localId: string; state: string }>(
			`SELECT "localId","state" FROM "BankSyncRecord" WHERE "identity"='polp:rec-draft'`,
		);
		expect(bound).toEqual({ localId: seed.localId, state: "APPLIED" });
	});
	test("a pending import of another installment of the plan does not hold back later installments", async () => {
		await sql.executeRaw(`WITH inserted_accounts AS (INSERT INTO "FinancialAccount" ("id","userId","type") VALUES ('probe-account','owner','CREDIT_CARD') RETURNING "id") INSERT INTO "FinancialAccountAsset" ("financialAccountId","assetCode","balance") VALUES ('probe-account','BRL',0);
   INSERT INTO "CreditCard" ("id","financialAccountId","creditLimit","dueDay","statementDay") VALUES ('probe-card','probe-account',1000,20,10);`);
		const target = {
			...binding,
			creditCardId: "probe-card",
			financialAccountId: null,
			remoteAccountId: "probe-remote",
		};
		const installment = (number: number, month: string | null) =>
			normalizeTransaction(
				{
					accountId: "probe-remote",
					amount: number === 1 ? 20.49 : 20.44,
					...(month ? { billId: `probe-bill-${number}` } : {}),
					date: "2026-03-06",
					description: "MP*2PRODUTOS",
					id: `probe-${number}`,
					installmentNumber: number,
					provider: "POLP",
					purchaseDate: "2026-03-06",
					purchaseTime: "18:31:00",
					totalAmount: 163.57,
					totalInstallments: 8,
				},
				true,
				month
					? [
							{
								closingDate: `2026-${month}-10`,
								dueDate: `2026-${month}-20`,
								id: `probe-bill-${number}`,
							},
						]
					: [],
			);
		expect(await processRemote(installment(1, null), target)).toBe("pending");
		// The first installment now waits in the review as an item no bank record holds, like one from a statement file.
		await sql.executeRaw(
			`UPDATE "BankSyncRecord" SET "state"='DISCARDED', "reviewItemId"=NULL WHERE "identity"='polp:probe-1'`,
		);
		expect(await processRemote(installment(5, "07"), target)).toBe("imported");
		expect(await processRemote(installment(7, "09"), target)).toBe("linked");
	});
	test("one run links the other installments of a purchase, past its pending statement imports", async () => {
		await sql.executeRaw(`WITH inserted_accounts AS (INSERT INTO "FinancialAccount" ("id","userId","type") VALUES ('run-account','owner','CREDIT_CARD') RETURNING "id") INSERT INTO "FinancialAccountAsset" ("financialAccountId","assetCode","balance") VALUES ('run-account','BRL',0);
   INSERT INTO "CreditCard" ("id","financialAccountId","creditLimit","dueDay","statementDay") VALUES ('run-card','run-account',1000,20,10);`);
		const target = {
			...binding,
			creditCardId: "run-card",
			financialAccountId: null,
			remoteAccountId: "run-remote",
		};
		const installment = (number: number, month: string) =>
			normalizeTransaction(
				{
					accountId: "run-remote",
					amount: 20.44,
					billId: `run-bill-${number}`,
					date: "2026-03-06",
					description: "RUN*2PRODUTOS",
					id: `run-${number}`,
					installmentNumber: number,
					provider: "POLP",
					purchaseDate: "2026-03-06",
					totalAmount: 163.52,
					totalInstallments: 8,
				},
				true,
				[{ closingDate: `2026-${month}-10`, dueDate: `2026-${month}-20`, id: `run-bill-${number}` }],
			);
		expect(await processRemote(installment(8, "10"), target)).toBe("imported");
		const [seed] = await sql.queryRaw<{ localId: string }>(
			`SELECT "localId" FROM "BankSyncRecord" WHERE "identity"='polp:run-8'`,
		);
		await sql.executeRaw(
			`INSERT INTO "CreditCardImport" ("id","userId","creditCardId","provider","fileName","statementDate","dueDate","status") VALUES ('run-file','owner','run-card','MERCADO_PAGO','fatura.pdf','2026-07-10','2026-07-20','PENDING'); INSERT INTO "CreditCardImportItem" ("id","creditCardImportId","externalId","purchaseDate","description","totalAmount","installments","currentInstallment","installmentAmount","reconciledCreditPurchaseId") VALUES ('run-item','run-file','run-file-5','2026-03-06','RUN*2PRODUTOS',163.52,8,5,20.44,'${seed.localId}')`,
		);
		const context: RecordContext = { claimed: new Set(), twins: [] };
		for (const [number, month, outcome] of [
			[8, "10", "unchanged"],
			[7, "09", "linked"],
			[5, "07", "linked"],
		] as const)
			expect(await processRemote(installment(number, month), target, "owner", context)).toBe(outcome);
		expect(
			await sql.queryRaw('SELECT * FROM "CreditPurchaseRecord" WHERE "description"=\'RUN*2PRODUTOS\''),
		).toHaveLength(1);
	});
	test("commands and abandoned runs stay in the environment that queued them", async () => {
		const { PostgresOutbox } = await import("~/shared/infra/outbox/PostgresOutbox");
		const { recoverBankSyncRuns } = await import("../application/sync");
		const outbox = new PostgresOutbox();
		await outbox.append({ ...syncEvent("own-run"), eventId: "own-command" });
		await sql.executeRaw(
			`INSERT INTO "OutboxEvent" ("id","eventType","aggregateType","aggregateId","userIds","occurredAt","schemaVersion","correlationId","environment") VALUES ('peer-command','command.bank-sync-sync','bankSync','peer-run',ARRAY['owner'],now(),1,'peer-run','zaimu_peer'), ('peer-domain','changed','bankSync','peer-run',ARRAY['owner'],now(),1,'peer-run','zaimu_peer')`,
		);
		const claimed = (await outbox.claim(10_000)).map(event => event.eventId);
		expect(claimed).toContain("own-command");
		expect(claimed).toContain("peer-domain");
		expect(claimed).not.toContain("peer-command");
		await sql.executeRaw(
			`INSERT INTO "BankSyncRun" ("id","userId","status","startedAt","environment") VALUES ('peer-stale','owner','QUEUED',now()-interval '1 hour','zaimu_peer')`,
		);
		await recoverBankSyncRuns();
		const [run] = await sql.queryRaw<{ lockedUntil: Date | null }>(
			`SELECT "lockedUntil" FROM "BankSyncRun" WHERE "id"='peer-stale'`,
		);
		expect(run!.lockedUntil).toBeNull();
		await sql.executeRaw(`UPDATE "BankSyncRun" SET "status"='CANCELED' WHERE "id"='peer-stale'`);
	});
	test("reading the review approves a draft the review reconciled to a single purchase", async () => {
		const target = {
			...binding,
			creditCardId: "card",
			financialAccountId: null,
			remoteAccountId: "remote-card",
		};
		const bank = (id: string, calendar: boolean, description: string) =>
			normalizeTransaction(
				{
					accountId: "remote-card",
					amount: 23.45,
					...(calendar ? { billId: "auto-bill" } : {}),
					date: "2026-10-09",
					description,
					id,
					installmentNumber: 1,
					provider: "POLP",
					purchaseDate: "2026-10-09",
					totalAmount: 23.45,
					totalInstallments: 1,
				},
				true,
				calendar ? [{ closingDate: "2026-11-01", dueDate: "2026-11-10", id: "auto-bill" }] : [],
			);
		expect(await processRemote(bank("auto-seed", true, "Compra manual"), target)).toBe("imported");
		const [seed] = await sql.queryRaw<{ localId: string }>(
			`SELECT "localId" FROM "BankSyncRecord" WHERE "identity"='polp:auto-seed'`,
		);
		expect(await processRemote(bank("auto-draft", false, "Nome do banco"), target)).toBe("pending");
		await sql.executeRaw(
			`UPDATE "BankSyncRecord" SET "state"='DISCARDED' WHERE "identity"='polp:auto-seed'; UPDATE "CreditInstallmentRecord" SET "hasImportedAmount"=false WHERE "purchaseId"='${seed.localId}'`,
		);
		const [draft] = await sql.queryRaw<{ importId: string }>(
			`SELECT "creditCardImportId" AS "importId" FROM "CreditCardImportItem" WHERE "description"='Nome do banco'`,
		);
		await sql.executeRaw(
			`INSERT INTO "BankSyncBinding" ("id","connectionId","remoteAccountId","creditCardId") VALUES ('binding-card','connection','remote-card','card') ON CONFLICT DO NOTHING`,
		);
		const { getImportReturn } = await import("~/modules/credit-card-imports/application/import-service");
		await getImportReturn("owner", draft.importId);
		const [bound] = await sql.queryRaw<{ localId: string; state: string }>(
			`SELECT "localId","state" FROM "BankSyncRecord" WHERE "identity"='polp:auto-draft'`,
		);
		expect(bound).toEqual({ localId: seed.localId, state: "APPLIED" });
	});
	test("an identical plan another bank record holds is not offered for reconciliation", async () => {
		await sql.executeRaw(`WITH inserted_accounts AS (INSERT INTO "FinancialAccount" ("id","userId","type") VALUES ('held-account','owner','CREDIT_CARD') RETURNING "id") INSERT INTO "FinancialAccountAsset" ("financialAccountId","assetCode","balance") VALUES ('held-account','BRL',0);
   INSERT INTO "CreditCard" ("id","financialAccountId","creditLimit","dueDay","statementDay") VALUES ('held-card','held-account',1000,20,10);`);
		const target = {
			...binding,
			creditCardId: "held-card",
			financialAccountId: null,
			remoteAccountId: "held-remote",
		};
		const installment = (purchase: string, time: string, number: number) => ({
			...normalizeTransaction(
				{
					accountId: "held-remote",
					amount: number === 1 ? 7.25 : 7.24,
					billId: `held-bill-${number}`,
					date: "2026-04-07",
					description: `HELD*LOJA ${number}/4`,
					id: `${purchase}-${number}`,
					installmentNumber: number,
					provider: "POLP",
					purchaseDate: "2026-04-07",
					totalAmount: 28.97,
					totalInstallments: 4,
				},
				true,
				[
					{
						closingDate: `2026-0${number + 3}-10`,
						dueDate: `2026-0${number + 3}-20`,
						id: `held-bill-${number}`,
					},
				],
			),
			time,
		});
		for (const number of [1, 2, 3, 4])
			await processRemote(installment("held-first", "18:04:07", number), target);
		for (const number of [1, 2, 3, 4])
			expect(await processRemote(installment("held-second", "13:13:45", number), target)).toBe(
				"pending",
			);
		const { getImportReturn } = await import("~/modules/credit-card-imports/application/import-service");
		const reviews = () =>
			sql.queryRaw<{ importId: string }>(
				`SELECT DISTINCT "creditCardImportId" AS "importId" FROM "CreditCardImportItem" i JOIN "CreditCardImport" b ON b."id"=i."creditCardImportId" WHERE b."creditCardId"='held-card'`,
			);
		const reviewItems = async () =>
			(
				await Promise.all(
					(await reviews()).map(async row => (await getImportReturn("owner", row.importId)).items),
				)
			)
				.flat()
				.toSorted((a, b) => a.currentInstallment - b.currentInstallment);
		const held = await reviewItems();
		expect(held.map(item => item.currentInstallment)).toEqual([1, 2, 3, 4]);
		expect(held.map(item => item.duplicates)).toEqual([[], [], [], []]);
		// Once no bank record holds it, the purchase is offered, compared on the same installment. The drafts are
		// marked as edited, so the review asks instead of reconciling them on its own.
		await sql.executeRaw(
			`UPDATE "CreditCardImportItem" SET "editedFields"='["description"]' WHERE "description" LIKE 'HELD*LOJA%'`,
		);
		await sql.executeRaw(
			`UPDATE "BankSyncRecord" SET "state"='DISCARDED' WHERE "identity" LIKE 'polp:held-first-%'`,
		);
		const free = await reviewItems();
		expect(
			free.map(item =>
				item.duplicates.map(duplicate => [duplicate.currentInstallment, duplicate.installmentAmount]),
			),
		).toEqual([[[1, 7.25]], [[2, 7.24]], [[3, 7.24]], [[4, 7.24]]]);
	});
	test("inconsistent totals stay in review without creating a purchase", async () => {
		const input = normalizeTransaction(
			{
				accountId: "remote-card",
				amount: 50,
				billId: "new-bill",
				date: "2026-08-20",
				description: "Invalid total",
				id: "invalid-total",
				installmentNumber: 1,
				provider: "POLP",
				purchaseDate: "2026-08-20",
				totalAmount: 10,
				totalInstallments: 2,
			},
			true,
			[{ closingDate: "2026-09-01", dueDate: "2026-09-10", id: "new-bill" }],
		);
		expect(
			await processRemote(input, {
				...binding,
				creditCardId: "card",
				financialAccountId: null,
				remoteAccountId: "remote-card",
			}),
		).toBe("pending");
		expect(
			await sql.queryRaw(`SELECT * FROM "CreditPurchaseRecord" WHERE "description"='Invalid total'`),
		).toHaveLength(0);
	});
	test("statement charges reconcile PDF identities and allow safe bank corrections", async () => {
		const target = {
			...binding,
			creditCardId: "card",
			financialAccountId: null,
			remoteAccountId: "remote-card",
		};
		const input = normalizeTransaction(
			{
				accountId: "remote-card",
				amount: 9,
				billId: "charge-bill",
				category: "CHARGE",
				date: "2026-08-01",
				description: "IOF",
				id: "charge",
				provider: "POLP",
			},
			true,
			[{ closingDate: "2026-09-01", dueDate: "2026-09-10", id: "charge-bill" }],
		);
		expect(await processRemote(input, target)).toBe("imported");
		expect(
			await processRemote(
				{ ...input, aliases: ["polp:charge-alias"], identity: "polp:charge-alias" },
				target,
			),
		).toBe("linked");
		expect(await processRemote({ ...input, amount: 10, totalAmount: 10 }, target)).toBe("imported");
		expect(
			await sql.queryRaw(`SELECT * FROM "CreditStatementCharge" WHERE "description"='IOF'`),
		).toHaveLength(1);
	});
	test("connecting creates a consent, adopts authorised conflicts and never stores or accepts others' consents", async () => {
		const { createConnection } = await import("../application/configuration");
		await sql.executeRaw(
			`INSERT INTO "BankSyncConnection" ("id","userId","provider","externalId","bankName","status","remoteAccounts") VALUES ('connection-other','other','POLP','other-consent','Bank','AUTHORISED','[]')`,
		);
		const previousFetch = globalThis.fetch;
		let mode: "created" | "authorised" | "other" | "active" | "progress" = "created";
		globalThis.fetch = polpMock(request => {
			if (request.path === "/institutions")
				return Response.json({
					data: [{ id: "bank", name: "Banco Teste", status: "OPERATIONAL", type: "PERSONAL" }],
					meta: {},
				});
			if (request.method === "POST" && request.path === "/consents") {
				if (mode === "created")
					return Response.json({
						data: {
							id: "consent-new",
							status: "AWAITING_AUTHORIZATION",
							url_to_authenticate: "https://bank.example/authorize",
						},
					});
				if (mode === "progress")
					return Response.json({ code: "CONSENT_CREATION_IN_PROGRESS" }, { status: 409 });
				const consent =
					mode === "authorised"
						? "consent-adopted"
						: mode === "active"
							? "consent-new"
							: "other-consent";
				return Response.json(
					{
						available_at: "2026-12-01T00:00:00Z",
						code: mode === "active" ? "AUTHORIZATION_LINK_ACTIVE" : "CONSENT_ALREADY_AUTHORISED",
						consent_id: consent,
					},
					{ status: 409 },
				);
			}
			return null;
		});
		const input = { institutionId: "bank", provider: "POLP", taxId: "12345678901" };
		try {
			// Bank sync is offered per country: Polp serves Brazil only.
			await expect(createConnection("owner", input)).rejects.toThrow("indisponível no seu país");
			await sql.executeRaw(`UPDATE "user" SET "preferredCountry"='US' WHERE "id"='owner'`);
			await expect(createConnection("owner", input)).rejects.toThrow("indisponível no seu país");
			await sql.executeRaw(`UPDATE "user" SET "preferredCountry"='BR' WHERE "id"='owner'`);
			await expect(createConnection("owner", { ...input, taxId: "123" })).rejects.toThrow(
				"CPF inválido",
			);
			const created = await createConnection("owner", input);
			expect(created.authorizeUrl).toBe("https://bank.example/authorize");
			expect(created.connection).toMatchObject({
				bankName: "Banco Teste",
				externalId: "consent-new",
				holder: { ending: "789-01", label: "CPF" },
				provider: "POLP",
				status: "AWAITING_AUTHORIZATION",
			});
			mode = "active";
			const active = await createConnection("owner", input);
			expect(active).toMatchObject({ authorizeUrl: null, availableAt: "2026-12-01T00:00:00Z" });
			expect(active.connection.id).toBe(created.connection.id);
			mode = "authorised";
			// A connection authorized before the holder was recorded learns it when connected again.
			await sql.executeRaw(
				`INSERT INTO "BankSyncConnection" ("id","userId","provider","externalId","bankName","status","remoteAccounts") VALUES ('connection-old','owner','POLP','consent-adopted','Bank','AUTHORISED','[]')`,
			);
			const adopted = await createConnection("owner", input);
			expect(adopted.connection).toMatchObject({
				externalId: "consent-adopted",
				holder: { ending: "789-01", label: "CPF" },
				id: "connection-old",
				status: "AUTHORISED",
			});
			expect(adopted.connection.remoteAccounts.map(a => a.kind)).toEqual(["BANK"]);
			mode = "other";
			await expect(createConnection("owner", input)).rejects.toThrow("outro usuário");
			mode = "progress";
			await expect(createConnection("owner", input)).rejects.toThrow("Aguarde");
			expect(
				await sql.queryRaw(`SELECT 1 FROM "BankSyncConnection" c WHERE c::text LIKE '%12345678901%'`),
			).toHaveLength(0);
			expect(
				await sql.queryRaw(
					`SELECT 1 FROM "BankSyncConnection" WHERE "userId"='other' AND "externalId"='other-consent'`,
				),
			).toHaveLength(1);
		} finally {
			globalThis.fetch = previousFetch;
		}
	});
	test("reauthorizing a pending connection replaces the consent whose link was lost", async () => {
		const { reauthorizeConnection } = await import("../application/configuration");
		await sql.executeRaw(`UPDATE "user" SET "preferredCountry"='BR' WHERE "id"='owner'`);
		await sql.executeRaw(
			`INSERT INTO "BankSyncConnection" ("id","userId","provider","externalId","institutionId","bankName","status","remoteAccounts") VALUES ('pending','owner','POLP','consent-lost','bank','Bank','AWAITING_AUTHORIZATION','[]'),('shared','other','POLP','consent-shared','bank','Bank','AWAITING_AUTHORIZATION','[]')`,
		);
		const previousFetch = globalThis.fetch;
		const calls: string[] = [];
		let active: string | null = "consent-lost";
		globalThis.fetch = polpMock(request => {
			if (request.path === "/institutions")
				return Response.json({
					data: [{ id: "bank", name: "Banco Teste", status: "OPERATIONAL", type: "PERSONAL" }],
					meta: {},
				});
			if (request.method === "DELETE") {
				calls.push(`revoke ${request.path}`);
				active = null;
				return new Response(null, { status: 204 });
			}
			if (request.method === "POST" && request.path === "/consents") {
				calls.push("create");
				if (active)
					return Response.json(
						{
							available_at: "2026-12-01T00:00:00Z",
							consent_id: active,
							reason: "AUTHORIZATION_LINK_ACTIVE",
						},
						{ status: 409 },
					);
				return Response.json({
					data: {
						id: "consent-replacement",
						status: "AWAITING_AUTHORIZATION",
						url_to_authenticate: "https://bank.example/again",
					},
				});
			}
			return null;
		});
		try {
			const replaced = await reauthorizeConnection("owner", "pending", { taxId: "12345678901" });
			expect(replaced.authorizeUrl).toBe("https://bank.example/again");
			expect(replaced.connection).toMatchObject({
				externalId: "consent-replacement",
				holder: { ending: "789-01", label: "CPF" },
				id: "pending",
			});
			expect(calls).toEqual(["create", "revoke /consents/consent-lost", "create"]);
			// A consent another connection points at is never revoked.
			calls.length = 0;
			active = "consent-shared";
			await expect(reauthorizeConnection("owner", "pending", { taxId: "12345678901" })).rejects.toThrow(
				"outro usuário",
			);
			expect(calls).toEqual(["create"]);
		} finally {
			globalThis.fetch = previousFetch;
			await sql.executeRaw(`DELETE FROM "BankSyncConnection" WHERE "id" IN ('pending','shared')`);
		}
	});
	test("provider institutions map to the catalog and reserve unknown ones with null configuration", async () => {
		const { syncProviderInstitutions } = await import("../application/institution-links");
		const { proposeInstitution } = await import("~/modules/accounts/application/universal-institutions");
		await sql.executeRaw(
			`INSERT INTO "user" ("id","email","name","role") VALUES ('catalog-admin','admin@example.test','Admin','ADMIN');
			 INSERT INTO "FinancialInstitution" ("id","name","normalizedName","status","aliases","operatingCountryCodes","accountTypes","updatedAt") VALUES ('approved-bank','Banco Aprovado','banco aprovado','APPROVED','{"Aprovado S.A."}','{BR}','{}',NOW())`,
		);
		const remote = [
			{
				id: "by-alias",
				logoUrl: null,
				name: "aprovado  s.a.",
				status: "OPERATIONAL",
				type: "PERSONAL" as const,
			},
			{
				id: "unknown",
				logoUrl: "http://insecure.example/logo.png",
				name: "Credi Teste",
				status: "OPERATIONAL",
				type: "BOTH" as const,
			},
			{
				id: "unknown-twin",
				logoUrl: null,
				name: "CREDI TESTE",
				status: "OPERATIONAL",
				type: "PERSONAL" as const,
			},
		];
		await syncProviderInstitutions("POLP", remote);
		await syncProviderInstitutions("POLP", remote);
		const links = await sql.queryRaw<{
			externalId: string;
			institutionId: string;
			logoUrl: string | null;
		}>(
			`SELECT "externalId","institutionId","logoUrl" FROM "FinancialInstitutionProviderLink" WHERE "provider"='POLP' ORDER BY "externalId"`,
		);
		expect(links.find(link => link.externalId === "by-alias")?.institutionId).toBe("approved-bank");
		const reservedId = links.find(link => link.externalId === "unknown")!.institutionId;
		// Same normalized name, one reservation; plain-http logos are never stored.
		expect(links.find(link => link.externalId === "unknown-twin")?.institutionId).toBe(reservedId);
		expect(links.find(link => link.externalId === "unknown")?.logoUrl).toBeNull();
		const [reserved] = await sql.queryRaw(`SELECT * FROM "FinancialInstitution" WHERE "id"=$1`, [
			reservedId,
		]);
		expect(reserved).toMatchObject({
			accountTypes: null,
			creditInstallmentRemainderOnFirst: null,
			creditStatementClosingInclusive: null,
			currency: null,
			operatingCountryCodes: null,
			status: "RESERVED",
			userId: null,
		});
		const { listInstitutionCatalog } =
			await import("~/modules/accounts/application/consolidate-legacy-institution");
		expect((await listInstitutionCatalog("owner", true)).map(row => row.id)).not.toContain(reservedId);
		// A user's suggestion waits for review; the admin's supervision publishes it, even with no change at all.
		const suggested = await proposeInstitution("owner", reservedId, "INSTITUTION_UPDATE", {});
		expect(suggested.status).toBe("PENDING");
		const twins = ["Credi Confirmada", "Credi Renomeada"].map((name, index) => ({
			id: `supervised-${index}`,
			logoUrl: null,
			name,
			status: "OPERATIONAL",
			type: "BOTH" as const,
		}));
		await syncProviderInstitutions("POLP", [...remote, ...twins]);
		const found = await sql.queryRaw<{ id: string }>(
			`SELECT "institutionId" AS "id" FROM "FinancialInstitutionProviderLink" WHERE "externalId" LIKE 'supervised-%' ORDER BY "externalId"`,
		);
		await proposeInstitution("catalog-admin", found[0]!.id, "INSTITUTION_UPDATE", {});
		await proposeInstitution("catalog-admin", found[1]!.id, "INSTITUTION_UPDATE", {
			creditStatementClosingInclusive: false,
			name: "Credi Nome Certo",
		});
		const catalog = await listInstitutionCatalog("owner");
		// Rules nobody informed stay null (default); an informed one is kept even when equal to the default.
		expect(catalog.find(row => row.id === found[0]!.id)).toMatchObject({
			accountTypes: null,
			creditInstallmentRemainderOnFirst: null,
			creditStatementClosingInclusive: null,
			name: "Credi Confirmada",
			status: "APPROVED",
		});
		expect(catalog.find(row => row.id === found[1]!.id)).toMatchObject({
			creditInstallmentRemainderOnFirst: null,
			creditStatementClosingInclusive: false,
			name: "Credi Nome Certo",
			status: "APPROVED",
		});
		// An informed rule can return to the default, and an approved institution still needs a change.
		await proposeInstitution("catalog-admin", found[1]!.id, "INSTITUTION_UPDATE", {
			creditStatementClosingInclusive: null,
		});
		expect(
			(await listInstitutionCatalog("owner")).find(row => row.id === found[1]!.id)
				?.creditStatementClosingInclusive,
		).toBeNull();
		await expect(
			proposeInstitution("catalog-admin", found[0]!.id, "INSTITUTION_UPDATE", {}),
		).rejects.toThrow("Nenhuma alteração");
		// Merging turns the reservation into an alias of the approved institution and moves its links.
		await proposeInstitution("catalog-admin", reservedId, "MERGE", { targetId: "approved-bank" });
		const [target] = await sql.queryRaw<{ aliases: string[] }>(
			`SELECT "aliases" FROM "FinancialInstitution" WHERE "id"='approved-bank'`,
		);
		expect(target?.aliases).toEqual(expect.arrayContaining(["Aprovado S.A.", "Credi Teste"]));
		expect(
			await sql.queryRaw(`SELECT 1 FROM "FinancialInstitutionProviderLink" WHERE "institutionId"=$1`, [
				reservedId,
			]),
		).toHaveLength(0);
		const [merged] = await sql.queryRaw(`SELECT "status" FROM "FinancialInstitution" WHERE "id"=$1`, [
			reservedId,
		]);
		expect(merged).toMatchObject({ status: "MERGED" });
	});
	test("webhook hints resolve the owner locally, drop unknown ids and queue one scoped run per window", async () => {
		// Webhooks are routed by the remote accounts the connection exposes.
		await sql.executeRaw(
			`UPDATE "BankSyncConnection" SET "remoteAccounts"='[{"id":"remote","kind":"BANK"}]' WHERE "id"='connection'`,
		);
		const { acceptWebhook } = await import("../application/signals");
		const { handleBankSyncSignal } = await import("../application/signals");
		const { handleBankSyncSync, syncStatus } = await import("../application/sync");
		const { findProvider } = await import("../infra/providers");
		const provider = findProvider("POLP")!;
		const hint = (resourceId: string) => ({
			event: "accounts.transactions",
			query_parameters: "fromUpdatedAt=2026-06-01T00:00:00Z",
			resource: "accounts",
			resource_id: resourceId,
		});
		expect(await acceptWebhook(provider, hint("unknown-account"))).toBe(false);
		expect(await acceptWebhook(provider, { event: "nope" })).toBe(false);
		expect(await acceptWebhook(provider, hint("remote"))).toBe(true);
		const signal = provider.parseWebhook(hint("remote"))!;
		const signalEvent = createSignalEvent(signal);
		await handleBankSyncSignal(signalEvent);
		await handleBankSyncSignal(signalEvent);
		const scoped = await sql.queryRaw<{
			id: string;
			scope: { remoteAccountId: string; window: unknown };
		}>(`SELECT "id","scope" FROM "BankSyncRun" WHERE "scope" IS NOT NULL AND "status"='QUEUED'`);
		expect(scoped).toHaveLength(1);
		expect(scoped[0].scope).toEqual({
			remoteAccountId: "remote",
			window: { fromUpdatedAt: "2026-06-01T00:00:00Z" },
		});
		// A manual full run owns the user's slot, so the signal run waits instead of racing it.
		await sql.executeRaw(
			`INSERT INTO "BankSyncRun" ("id","userId","status","lockedUntil","workerToken") VALUES ('active-run','owner','RUNNING',now()+interval '2 minutes','other-worker')`,
		);
		await expect(handleBankSyncSync(syncEvent(scoped[0].id))).rejects.toThrow("Busca já em execução");
		await sql.executeRaw(
			`UPDATE "BankSyncRun" SET "status"='COMPLETED', "lockedUntil"=NULL WHERE "id"='active-run'`,
		);
		const previousFetch = globalThis.fetch;
		const queries: string[] = [];
		// The last complete read predates the hint: the webhook run must also cover the gap before it.
		await sql.executeRaw(
			`UPDATE "BankSyncBinding" SET "syncedThrough"='2026-05-10T12:00:00Z' WHERE "id"='binding'`,
		);
		globalThis.fetch = polpMock(request => {
			if (!/^\/accounts\/remote\/transactions$/.test(request.path)) return null;
			queries.push(request.search);
			return Response.json({ data: [accountTransaction("scoped-tx", "9.00")], meta: {} });
		});
		try {
			await handleBankSyncSync(syncEvent(scoped[0].id));
			expect((await syncStatus("owner", scoped[0].id)).run?.status).toBe("COMPLETED");
			expect(queries).toHaveLength(1);
			expect(queries[0]).toContain("fromUpdatedAt=2026-05-09T12%3A00%3A00.000Z");
		} finally {
			globalThis.fetch = previousFetch;
		}
	}, 120000);
	test("identical bank records fetched together stay distinct transactions, with or without times", async () => {
		const description = "Pagamento com Pix HOSTGATOR";
		const first = remote("twin-a", { amount: -98.99, date: "2026-04-08", description });
		const second = remote("twin-b", { amount: -98.99, date: "2026-04-08", description });
		const claimed = new Set<string>();
		expect(await processRemote(first, binding, "owner", { claimed, twins: [second.identity] })).toBe(
			"imported",
		);
		expect(await processRemote(second, binding, "owner", { claimed, twins: [first.identity] })).toBe(
			"imported",
		);
		const count = async () =>
			(
				await sql.queryRaw<{ count: number }>(
					`SELECT count(*)::integer AS "count" FROM "Transaction" WHERE "description"=$1`,
					[description],
				)
			)[0].count;
		expect(await count()).toBe(2);
		expect(
			await processRemote(first, binding, "owner", { claimed: new Set(), twins: [second.identity] }),
		).toBe("unchanged");
		expect(await count()).toBe(2);
		// Another fetch where the first twin is only known from the database must not take over its entry.
		const third = remote("twin-c", { amount: -98.99, date: "2026-04-08", description });
		expect(
			await processRemote(third, binding, "owner", {
				claimed: new Set(),
				twins: [first.identity, second.identity],
			}),
		).toBe("imported");
		expect(await count()).toBe(3);
	});
	test("a record fetched later never takes over an entry already bound to another record", async () => {
		const description = "Débito de Cashback para Fatura do Cartão";
		const first = remote("cashback-a", { amount: -0.82, date: "2025-12-19", description });
		const second = remote("cashback-b", { amount: -0.82, date: "2025-12-19", description });
		// Separate fetches: neither knows the other as a twin and the first claim is gone from memory.
		expect(await processRemote(first, binding, "owner", { claimed: new Set(), twins: [] })).toBe(
			"imported",
		);
		expect(await processRemote(second, binding, "owner", { claimed: new Set(), twins: [] })).toBe(
			"imported",
		);
		const bound = await sql.queryRaw<{ count: number }>(
			`SELECT count(*)::integer AS "count" FROM "BankSyncRecord" WHERE "identity" = ANY($1::text[]) AND "state"='APPLIED' GROUP BY "localId"`,
			[[first.identity, second.identity]],
		);
		expect(bound.map(row => row.count)).toEqual([1, 1]);
	});
	test("a single same-day, same-value entry links on its own; a clearly different time does not", async () => {
		await sql.executeRaw(
			`INSERT INTO "Transaction" ("id","userId","amount","date","time","description","type","originFinancialAccountId") VALUES ('manual-a','owner',10,'2026-04-01','19:52:00','2 espetinhos','EXPENSE','account'),('manual-b','owner',11,'2026-04-02','19:30:00','Espetinho','EXPENSE','account'),('manual-c','owner',12,'2026-04-03','19:30:00','Lanche','INCOME','account')`,
		);
		expect(
			await processRemote(
				remote("unambiguous", {
					amount: -10,
					date: "2026-04-01",
					description: "Pagamento com Pix Fabio",
				}),
			),
		).toBe("linked");
		const [linked] = await sql.queryRaw<{ localId: string; state: string }>(
			`SELECT "localId","state" FROM "BankSyncRecord" WHERE "identity"='polp:unambiguous'`,
		);
		expect(linked).toMatchObject({ localId: "manual-a", state: "APPLIED" });
		expect(
			await processRemote(
				remote("other-time", {
					amount: -11,
					date: "2026-04-02",
					description: "Pagamento com Pix Alan",
					purchaseTime: "08:00:00",
				}),
			),
		).toBe("imported");
		expect(
			await processRemote(
				remote("close-time", {
					amount: -11,
					date: "2026-04-02",
					description: "Pagamento com Pix Alan",
					purchaseTime: "19:35:00",
				}),
			),
		).toBe("linked");
		// An income of the same value is not the expense, whatever the description says.
		expect(
			await processRemote(
				remote("opposite", { amount: 12, date: "2026-04-03", description: "Lanche" }),
			),
		).toBe("linked");
		expect(
			await processRemote(
				remote("opposite-sign", { amount: -12, date: "2026-04-03", description: "Lanche" }),
			),
		).toBe("imported");
	});
	test("a transfer links on its own to the bank record of the same side of the account, and keeps its type", async () => {
		await sql.executeRaw(
			`WITH inserted AS (INSERT INTO "FinancialAccount" ("id","userId","type") VALUES ('owner-second-account','owner','CHECKING') RETURNING "id") INSERT INTO "FinancialAccountAsset" ("financialAccountId","assetCode","balance") SELECT "id",'BRL',0 FROM inserted`,
		);
		await sql.executeRaw(
			`INSERT INTO "Transaction" ("id","userId","amount","date","time","type","originFinancialAccountId","destinationFinancialAccountId") VALUES ('transfer-out','owner',20,'2026-04-10','23:56:00','TRANSFER','account','owner-second-account'),('transfer-in','owner',30,'2026-04-11','10:00:00','TRANSFER','owner-second-account','account')`,
		);
		expect(
			await processRemote(
				remote("transfer-out", {
					amount: -20,
					date: "2026-04-10",
					description: "Pix enviado - Fulano",
					purchaseTime: "23:56:00",
				}),
			),
		).toBe("linked");
		expect(
			await processRemote(
				remote("transfer-in", {
					amount: 30,
					date: "2026-04-11",
					description: "Pix recebido - Fulano",
					purchaseTime: "10:00:00",
				}),
			),
		).toBe("linked");
		const linked = await sql.queryRaw<{ identity: string; localId: string; state: string }>(
			`SELECT "identity","localId","state" FROM "BankSyncRecord" WHERE "identity" IN ('polp:transfer-out','polp:transfer-in') ORDER BY "identity" DESC`,
		);
		expect(linked).toMatchObject([
			{ localId: "transfer-out", state: "APPLIED" },
			{ localId: "transfer-in", state: "APPLIED" },
		]);
		const types = await sql.queryRaw<{ type: string }>(
			`SELECT "type" FROM "Transaction" WHERE "id" IN ('transfer-out','transfer-in')`,
		);
		expect(types.every(row => row.type === "TRANSFER")).toBe(true);
		// The other side of an outgoing transfer is not this account's movement.
		await sql.executeRaw(
			`INSERT INTO "Transaction" ("id","userId","amount","date","time","type","originFinancialAccountId","destinationFinancialAccountId") VALUES ('transfer-wrong-side','owner',40,'2026-04-12','09:00:00','TRANSFER','account','owner-second-account')`,
		);
		expect(
			await processRemote(
				remote("income-wrong-side", {
					amount: 40,
					date: "2026-04-12",
					description: "Pix recebido - Ciclano",
					purchaseTime: "09:00:00",
				}),
			),
		).not.toBe("linked");
	});
	test("money taken from a pocket and sent away at once links to its transfer, not held back by the outflow", async () => {
		await sql.executeRaw(
			`WITH inserted AS (INSERT INTO "FinancialAccount" ("id","userId","type","name") VALUES ('pocket-passthrough','owner','SAVINGS','Passagem') RETURNING "id") INSERT INTO "FinancialAccountAsset" ("financialAccountId","assetCode","balance") SELECT "id",'BRL',0 FROM inserted`,
		);
		await sql.executeRaw(
			`INSERT INTO "Transaction" ("id","userId","amount","date","time","type","originFinancialAccountId","destinationFinancialAccountId") VALUES ('passthrough-in','owner',1482.37,'2026-04-14','13:45:00','TRANSFER','pocket-passthrough','account'),('passthrough-out','owner',1482.37,'2026-04-14','13:46:00','EXPENSE','account',NULL)`,
		);
		const withdraw = remote("passthrough-in", {
			amount: 1482.37,
			date: "2026-04-14",
			description: "Dinheiro retirado Passagem",
			purchaseTime: "13:45:00",
		});
		const send = remote("passthrough-out", {
			amount: -1482.37,
			date: "2026-04-14",
			description: "Pix enviado - Fulano",
			purchaseTime: "13:46:00",
		});
		expect(await processRemote(withdraw)).toBe("linked");
		expect(await processRemote(send)).toBe("linked");
		expect(
			await sql.queryRaw(
				`SELECT "identity","localId","state" FROM "BankSyncRecord" WHERE "identity" LIKE 'polp:passthrough-%' ORDER BY "identity"`,
			),
		).toMatchObject([
			{ localId: "passthrough-in", state: "APPLIED" },
			{ localId: "passthrough-out", state: "APPLIED" },
		]);
		expect(
			await sql.queryRaw(
				`SELECT "type","originFinancialAccountId" FROM "Transaction" WHERE "id"='passthrough-in'`,
			),
		).toMatchObject([{ originFinancialAccountId: "pocket-passthrough", type: "TRANSFER" }]);
	});
	test("a recurrence entry the bank confirms takes the bank's value and keeps its name", async () => {
		await sql.executeRaw(
			`INSERT INTO "Recurrence" ("id","userId","name","amount","movement","unit","interval","dayOfMonth","startDate","materializedThrough","originFinancialAccountId") VALUES ('rec-net','owner','Netflix',55.9,'EXPENSE','MONTH',1,10,'2026-04-01','2026-04-30','account');
   INSERT INTO "Transaction" ("id","userId","amount","date","description","type","originFinancialAccountId","recurrenceId","recurrenceOccurrenceDate") VALUES ('rec-net-tx','owner',55.9,'2026-04-10','Netflix','EXPENSE','account','rec-net','2026-04-10');
   INSERT INTO "RecurrenceOccurrence" ("recurrenceId","date","transactionId") VALUES ('rec-net','2026-04-10','rec-net-tx');`,
		);
		expect(
			await processRemote(
				remote("netflix", {
					amount: -59.9,
					date: "2026-04-10",
					description: "Pagamento com Pix NETFLIX COM",
				}),
			),
		).toBe("linked");
		const [saved] = await sql.queryRaw<{ amount: string; description: string; recurrenceId: string }>(
			`SELECT "amount"::text AS "amount","description","recurrenceId" FROM "Transaction" WHERE "id"='rec-net-tx'`,
		);
		expect(saved).toMatchObject({ description: "Netflix", recurrenceId: "rec-net" });
		expect(Number(saved.amount)).toBe(59.9);
		expect(
			(
				await sql.queryRaw<{ localId: string }>(
					`SELECT "localId" FROM "BankSyncRecord" WHERE "identity"='polp:netflix' AND "state"='APPLIED'`,
				)
			)[0].localId,
		).toBe("rec-net-tx");
		// The bank repeating the same record changes nothing and a later correction still applies.
		expect(
			await processRemote(
				remote("netflix", {
					amount: -59.9,
					date: "2026-04-10",
					description: "Pagamento com Pix NETFLIX COM",
				}),
			),
		).toBe("unchanged");
		expect(
			await processRemote(
				remote("netflix", {
					amount: -60.9,
					date: "2026-04-10",
					description: "Pagamento com Pix NETFLIX COM",
				}),
			),
		).toBe("imported");
	});
	test("a bank record that arrives before the schedule is adopted instead of duplicated", async () => {
		await sql.executeRaw(
			`INSERT INTO "Recurrence" ("id","userId","name","amount","movement","unit","interval","dayOfMonth","startDate","materializedThrough","originFinancialAccountId") VALUES ('rec-rent','owner','Aluguel',1500,'EXPENSE','MONTH',1,5,'2026-05-01','2026-04-30','account')`,
		);
		expect(
			await processRemote(
				remote("rent", {
					amount: -1500,
					date: "2026-05-04",
					description: "Pix enviado Imobiliaria Centro",
				}),
			),
		).toBe("imported");
		const { materializeRecurrence } = await import("~/modules/recurring/application/recurrences");
		await materializeRecurrence("owner", "rec-rent", "2026-05-31");
		const rows = await sql.queryRaw<{ id: string; description: string; recurrenceId: string | null }>(
			`SELECT "id","description","recurrenceId" FROM "Transaction" WHERE "originFinancialAccountId"='account' AND "date">='2026-05-02' AND "date"<='2026-05-31'`,
		);
		expect(rows).toHaveLength(1);
		expect(rows[0]).toMatchObject({
			description: "Pix enviado Imobiliaria Centro",
			recurrenceId: "rec-rent",
		});
		const [occurrence] = await sql.queryRaw<{ transactionId: string }>(
			`SELECT "transactionId" FROM "RecurrenceOccurrence" WHERE "recurrenceId"='rec-rent' AND "date"='2026-05-05'`,
		);
		expect(occurrence.transactionId).toBe(rows[0].id);
		// The adoption is not a local edit: a later bank correction still applies by itself.
		expect(
			await processRemote(
				remote("rent", {
					amount: -1510,
					date: "2026-05-04",
					description: "Pix enviado Imobiliaria Centro",
				}),
			),
		).toBe("imported");
	});
	test("untouched reviews that became unambiguous settle themselves, yields included", async () => {
		await sql.executeRaw(
			`INSERT INTO "Transaction" ("id","userId","amount","date","description","type","originFinancialAccountId") VALUES ('cafe-a','owner',30,'2026-04-20','Cafe A','EXPENSE','account'),('cafe-b','owner',30,'2026-04-20','Cafe B','EXPENSE','account')`,
		);
		const cafe = remote("settling", { amount: -30, date: "2026-04-20", description: "Padaria" });
		expect(await processRemote(cafe)).toBe("pending");
		const [review] = await sql.queryRaw<{ reviewItemId: string }>(
			`SELECT "reviewItemId" FROM "BankSyncRecord" WHERE "identity"='polp:settling'`,
		);
		expect(await processRemote(cafe)).toBe("unchanged");
		await sql.executeRaw(`DELETE FROM "Transaction" WHERE "id"='cafe-b'`);
		expect(await processRemote(cafe)).toBe("linked");
		expect(
			await sql.queryRaw(`SELECT 1 FROM "TransactionImportItem" WHERE "id"=$1`, [review.reviewItemId]),
		).toHaveLength(0);
		expect(
			(
				await sql.queryRaw<{ localId: string; state: string }>(
					`SELECT "localId","state" FROM "BankSyncRecord" WHERE "identity"='polp:settling'`,
				)
			)[0],
		).toMatchObject({ localId: "cafe-a", state: "APPLIED" });
		await sql.executeRaw(`INSERT INTO "TransactionImport" ("id","userId","financialAccountId","provider","fileName") VALUES ('yield-pdf','owner','account','NUBANK','PDF');
   INSERT INTO "TransactionImportItem" ("id","transactionImportId","amount","date","description","type","destinationFinancialAccountId") VALUES ('yield-pdf-a','yield-pdf',2.5,'2026-04-21','Rendimentos','YIELD','account'),('yield-pdf-b','yield-pdf',2.5,'2026-04-21','Rendimentos','YIELD','account');`);
		const income = {
			...remote("legacy-yield", { amount: 2.5, date: "2026-04-21", description: "Rendimentos" }),
			time: null,
		};
		expect(await processRemote(income)).toBe("pending");
		await sql.executeRaw(`DELETE FROM "TransactionImportItem" WHERE "transactionImportId"='yield-pdf'`);
		expect(await processRemote(income)).toBe("imported");
		expect(
			(
				await sql.queryRaw<{ amount: string; kind: string; origin: string }>(
					`SELECT "amount"::text AS "amount","kind","origin" FROM "FinancialAccountYield" WHERE "financialAccountId"='account' AND "date"='2026-04-21'`,
				)
			)[0],
		).toMatchObject({ kind: "MANUAL", origin: "USER" });
	});
	test("an untouched review left without candidates imports the record as new", async () => {
		await sql.executeRaw(
			`INSERT INTO "Transaction" ("id","userId","amount","date","description","type","originFinancialAccountId") VALUES ('nm-a','owner',41,'2026-04-22','Nm A','EXPENSE','account'),('nm-b','owner',41,'2026-04-22','Nm B','EXPENSE','account')`,
		);
		const record = remote("no-match", { amount: -41, date: "2026-04-22", description: "Sem par" });
		expect(await processRemote(record)).toBe("pending");
		await sql.executeRaw(`DELETE FROM "Transaction" WHERE "id" IN ('nm-a','nm-b')`);
		expect(await processRemote(record)).toBe("imported");
		expect(
			await sql.queryRaw(`SELECT 1 FROM "TransactionImportItem" WHERE "description"='Sem par'`),
		).toHaveLength(0);
		expect(
			(
				await sql.queryRaw<{ state: string }>(
					`SELECT "state" FROM "BankSyncRecord" WHERE "identity"='polp:no-match'`,
				)
			)[0],
		).toMatchObject({ state: "APPLIED" });
	});
	test("disconnect revokes at the provider, removes connections and bindings, preserves history and aliases", async () => {
		const previousFetch = globalThis.fetch;
		const revoked: string[] = [];
		globalThis.fetch = polpMock(request => {
			if (request.method !== "DELETE") return null;
			revoked.push(request.path);
			return new Response(null, { status: 204 });
		});
		try {
			await disconnect("owner");
		} finally {
			globalThis.fetch = previousFetch;
		}
		expect(revoked).toContain("/consents/item");
		expect(await sql.queryRaw('SELECT * FROM "BankSyncBinding"')).toHaveLength(0);
		expect(
			await sql.queryRaw('SELECT * FROM "BankSyncConnection" WHERE "userId"=$1', ["owner"]),
		).toHaveLength(0);
		expect(
			await sql.queryRaw('SELECT * FROM "BankSyncConnection" WHERE "userId"=$1', ["other"]),
		).toHaveLength(1);
		expect((await sql.queryRaw('SELECT * FROM "Transaction"')).length).toBeGreaterThan(0);
		expect((await sql.queryRaw('SELECT * FROM "BankSyncIdentity"')).length).toBeGreaterThan(0);
	});
	test("the CNPJ names the store as the catalog does, learns the user's choice and never publishes a person", async () => {
		const taxId = "11222333000181";
		const outflow = (id: string, changes = {}) =>
			remote(id, {
				counterpartyName: "Olx",
				counterpartyTaxId: "11.222.333/0001-81",
				description: `Compra ${id}`,
				...changes,
			});
		const storeOf = async (id: string) =>
			(
				await sql.queryRaw<{ storeName: string | null }>(
					`SELECT t."storeName" FROM "BankSyncRecord" r JOIN "Transaction" t ON t."id"=r."localId" WHERE r."identity"=$1`,
					[`polp:${id}`],
				)
			)[0]?.storeName;
		const { learnStoreTaxIds, storesForBankEntry } =
			await import("~/modules/stores/application/store-tax-ids");
		const { resolveStore } = await import("~/modules/stores/application/resolve-store");
		await processRemote(outflow("tax-1", { amount: -11.01, date: "2026-02-01" }));
		expect(await storeOf("tax-1")).toBe("Olx");
		// The user changed the entry's store: from now on that is the store of this CNPJ.
		await resolveStore("owner", "OLX Brasil");
		await sql.executeRaw(
			`UPDATE "Transaction" SET "storeName"='OLX Brasil' WHERE "id"=(SELECT "localId" FROM "BankSyncRecord" WHERE "identity"='polp:tax-1')`,
		);
		await learnStoreTaxIds("owner");
		await processRemote(outflow("tax-2", { amount: -11.02, date: "2026-02-02" }));
		expect(await storeOf("tax-2")).toBe("OLX Brasil");
		// A second store picked for the same CNPJ: nothing can tell them apart, so the user chooses.
		await resolveStore("owner", "OLX Pay");
		await sql.executeRaw(
			`UPDATE "Transaction" SET "storeName"='OLX Pay' WHERE "id"=(SELECT "localId" FROM "BankSyncRecord" WHERE "identity"='polp:tax-2')`,
		);
		await learnStoreTaxIds("owner");
		await processRemote(outflow("tax-3", { amount: -11.03, date: "2026-02-03" }));
		expect(await storeOf("tax-3")).toBeNull();
		const [entry] = await sql.queryRaw<{ localId: string }>(
			`SELECT "localId" FROM "BankSyncRecord" WHERE "identity"='polp:tax-3'`,
		);
		expect((await storesForBankEntry("owner", entry.localId)).map(store => store.name).sort()).toEqual([
			"OLX Brasil",
			"OLX Pay",
			"Olx",
		]);
		expect(await storesForBankEntry("other", entry.localId)).toEqual([]);
		expect(
			await sql.queryRaw(`SELECT "source" FROM "StoreTaxId" WHERE "taxId"=$1 ORDER BY "source"`, [
				taxId,
			]),
		).toEqual([{ source: "AUTO" }, { source: "USER" }, { source: "USER" }]);
		await processRemote(
			outflow("tax-person", {
				amount: -11.04,
				counterpartyName: "Pessoa Teste",
				counterpartyTaxId: "529.982.247-25",
				date: "2026-02-04",
			}),
		);
		expect(await storeOf("tax-person")).toBe("Pessoa Teste");
		expect(
			await sql.queryRaw(`SELECT 1 FROM "Store" WHERE "normalizedName"='pessoa teste'`),
		).toHaveLength(0);
	});
	test("a card refund with a single purchase of the same store, value and date settles by itself", async () => {
		await sql.executeRaw(`WITH inserted_accounts AS (INSERT INTO "FinancialAccount" ("id","userId","type") VALUES ('refund-account','owner','CREDIT_CARD') RETURNING "id") INSERT INTO "FinancialAccountAsset" ("financialAccountId","assetCode","balance") VALUES ('refund-account','BRL',0);
   INSERT INTO "CreditCard" ("id","financialAccountId","creditLimit","dueDay","statementDay") VALUES ('refund-card','refund-account',1000,10,1);`);
		const target = {
			...binding,
			creditCardId: "refund-card",
			financialAccountId: null,
			remoteAccountId: "remote-refund-card",
		};
		const bill = { closingDate: "2026-07-01", dueDate: "2026-07-10", id: "refund-bill" };
		const card = (id: string, amount: number, day: string, changes = {}) =>
			normalizeTransaction(
				{
					accountId: "remote-refund-card",
					amount,
					billId: bill.id,
					counterpartyName: "Loja Azul",
					counterpartyTaxId: "11444777000161",
					date: `2026-06-${day}`,
					description: amount < 0 ? `ESTORNO ${id}` : `AZUL*${id}`,
					id,
					provider: "POLP",
					purchaseDate: `2026-06-${day}`,
					...changes,
				},
				true,
				[bill],
			);
		const { settleCardReviews } = await import("../application/settle-card-reviews");
		const settle = () => sql.withRawTransaction(() => settleCardReviews("owner", "refund-card"));
		const state = async (id: string) =>
			(
				await sql.queryRaw<{ localKind: string | null; state: string }>(
					`SELECT "state","localKind" FROM "BankSyncRecord" WHERE "identity"=$1`,
					[`polp:${id}`],
				)
			)[0];
		expect(await processRemote(card("buy", 80, "05"), target)).toBe("imported");
		expect(await processRemote(card("back", -80, "20"), target)).toBe("pending");
		// Same store, another value: stays for the user.
		expect(await processRemote(card("partial", -30, "21"), target)).toBe("pending");
		expect(await settle()).toBe(1);
		expect(await state("back")).toEqual({ localKind: "REFUND", state: "APPLIED" });
		expect(await state("partial")).toEqual({ localKind: null, state: "REVIEW" });
		const [refund] = await sql.queryRaw<{ purchase: string }>(
			`SELECT p."description" AS "purchase" FROM "CreditRefundRecord" f JOIN "CreditPurchaseRecord" p ON p."id"=f."purchaseId" WHERE p."creditCardId"='refund-card'`,
		);
		expect(refund.purchase).toBe("AZUL*buy");
		expect(await settle()).toBe(0);
		// Two equal purchases of the store: ambiguous.
		await processRemote(card("twin-1", 45, "06"), target);
		await processRemote(card("twin-2", 45, "07"), target);
		await processRemote(card("twin-back", -45, "22"), target);
		// Another company with the same value, and a purchase made after the refund.
		await processRemote(
			card("other", 60, "08", { counterpartyName: "Outra", counterpartyTaxId: "11222333000181" }),
			target,
		);
		await processRemote(card("later", 60, "25"), target);
		await processRemote(card("other-back", -60, "23"), target);
		expect(await settle()).toBe(0);
		expect((await state("twin-back")).state).toBe("REVIEW");
		expect((await state("other-back")).state).toBe("REVIEW");
		// The review offers each refund only the purchases of its store, by CNPJ or known name.
		const { matchRefundStores } = await import("../application/refund-stores");
		const [review] = await sql.queryRaw<{ id: string; storeName: string }>(
			`SELECT "id","storeName" FROM "CreditCardImportItem" WHERE "description"='ESTORNO partial'`,
		);
		const purchases = await sql.queryRaw<{ id: string; storeName: string | null; description: string }>(
			`SELECT "id","storeName","description" FROM "CreditPurchaseRecord" WHERE "creditCardId"='refund-card' AND "description" IN ('AZUL*buy','AZUL*other')`,
		);
		const bought = purchases.find(row => row.description === "AZUL*buy")!;
		const elsewhere = { id: "elsewhere", storeName: "Outra" };
		const renamed = { ...bought, storeName: "Nome do usuario" };
		const { itemsBySource: offered } = await matchRefundStores("owner", [review], [renamed, elsewhere]);
		expect(offered.get(bought.id)).toEqual([review.id]);
		expect(offered.get("elsewhere")).toEqual([]);
		// An item left without a store still follows the one its bank record tells, unless the user cleared it.
		const blank = { ...review, storeName: null };
		const byRecord = await matchRefundStores("owner", [blank], [bought, elsewhere]);
		expect(byRecord.itemsBySource.get(bought.id)).toEqual([review.id]);
		expect(byRecord.itemsBySource.get("elsewhere")).toEqual([]);
		const cleared = await matchRefundStores(
			"owner",
			[{ ...blank, editedFields: ["storeName"] }],
			[bought, elsewhere],
		);
		expect(cleared.named.size).toBe(0);
		expect(cleared.itemsBySource.get("elsewhere")).toEqual([review.id]);
	});
	test("a refund covering a plan the bank anticipated settles it as one operation", async () => {
		await sql.executeRaw(`WITH inserted_accounts AS (INSERT INTO "FinancialAccount" ("id","userId","type") VALUES ('early-account','owner','CREDIT_CARD') RETURNING "id") INSERT INTO "FinancialAccountAsset" ("financialAccountId","assetCode","balance") VALUES ('early-account','BRL',0);
   INSERT INTO "CreditCard" ("id","financialAccountId","creditLimit","dueDay","statementDay") VALUES ('early-card','early-account',10000,22,15);`);
		const target = {
			...binding,
			creditCardId: "early-card",
			financialAccountId: null,
			remoteAccountId: "remote-early-card",
		};
		const bill = { closingDate: "2026-04-15", dueDate: "2026-04-22", id: "early-bill" };
		const card = (id: string, amount: number, day: string, installment = 1, total = 6) =>
			normalizeTransaction(
				{
					accountId: "remote-early-card",
					amount,
					billId: bill.id,
					counterpartyName: "OLX",
					date: `2026-04-${day}`,
					description: "ZP *OLX PEDRO CLEMNETE",
					id,
					installmentNumber: installment,
					provider: "POLP",
					purchaseDate: `2026-04-${day}`,
					totalInstallments: total,
				},
				true,
				[bill],
			);
		expect(await processRemote(card("early-1", 721.49, "04", 1), target)).toBe("imported");
		const outcomes = [];
		for (const number of [2, 3, 4, 5, 6])
			outcomes.push(await processRemote(card(`early-${number}`, 721.48, "04", number), target));
		expect(await processRemote(card("early-back", -4328.89, "08", 1, 1), target)).toBe("pending");
		const { settleCardReviews } = await import("../application/settle-card-reviews");
		const settle = () => sql.withRawTransaction(() => settleCardReviews("owner", "early-card"));
		expect(await settle()).toBe(1);
		const rows = await sql.queryRaw<{ amount: number; statementDate: string; total: string }>(
			`SELECT i."amount", s."statementDate"::text, p."totalAmount"::text AS "total" FROM "CreditInstallmentRecord" i JOIN "CreditPurchaseRecord" p ON p."id"=i."purchaseId" JOIN "CreditCardStatement" s ON s."id"=i."statementId" WHERE p."creditCardId"='early-card' ORDER BY i."number"`,
		);
		expect(rows.map(row => Number(row.amount))).toEqual([721.49, 721.48, 721.48, 721.48, 721.48, 721.48]);
		expect(new Set(rows.map(row => row.statementDate))).toEqual(new Set(["2026-04-15"]));
		expect(Number(rows[0]!.total)).toBe(4328.89);
		const refunds = await sql.queryRaw<{ amount: string }>(
			`SELECT f."amount"::text FROM "CreditRefundRecord" f JOIN "CreditPurchaseRecord" p ON p."id"=f."purchaseId" WHERE p."creditCardId"='early-card'`,
		);
		expect(refunds.map(row => Number(row.amount))).toEqual([4328.89]);
		expect(
			await sql.queryRaw(
				`SELECT 1 FROM "CreditCardImport" WHERE "creditCardId"='early-card' AND "status"='PENDING' AND EXISTS (SELECT 1 FROM "CreditCardImportItem" i WHERE i."creditCardImportId"="CreditCardImport"."id")`,
			),
		).toHaveLength(0);
		// Reading the same records again changes nothing.
		for (const number of [2, 6])
			expect(await processRemote(card(`early-${number}`, 721.48, "04", number), target)).toBe(
				"unchanged",
			);
		expect(await settle()).toBe(0);
	});
	/** A card bound to its own remote account, and its bank records for one billed statement. */
	async function ruleCard(name: string) {
		await sql.executeRaw(`WITH inserted_accounts AS (INSERT INTO "FinancialAccount" ("id","userId","type") VALUES ('${name}-account','owner','CREDIT_CARD') RETURNING "id") INSERT INTO "FinancialAccountAsset" ("financialAccountId","assetCode","balance") VALUES ('${name}-account','BRL',0);
   INSERT INTO "CreditCard" ("id","financialAccountId","creditLimit","dueDay","statementDay") VALUES ('${name}','${name}-account',10000,22,15);`);
		const target = {
			...binding,
			creditCardId: name,
			financialAccountId: null,
			remoteAccountId: `remote-${name}`,
		};
		const bill = { closingDate: "2026-04-15", dueDate: "2026-04-22", id: `${name}-bill` };
		const line = (id: string, amount: number, description: string, changes = {}) =>
			normalizeTransaction(
				{
					accountId: target.remoteAccountId,
					amount,
					billId: bill.id,
					date: "2026-04-04",
					description,
					id: `${name}-${id}`,
					provider: "POLP",
					purchaseDate: "2026-04-04",
					...changes,
				},
				true,
				[bill],
			);
		const { settleCardReviews } = await import("../application/settle-card-reviews");
		return {
			line,
			settle: () => sql.withRawTransaction(() => settleCardReviews("owner", name)),
			target,
		};
	}
	test("a purchase billed on the statement closing that same day is imported and stays on it", async () => {
		const { line, target } = await ruleCard("closing-day-card");
		const day = { date: "2026-04-15", purchaseDate: "2026-04-15" };
		expect(await processRemote(line("fuel", 274.6, "POSTO", day), target)).toBe("imported");
		expect(await installments("closing-day-card")).toEqual([{ statementDate: "2026-04-15" }]);
		// Any later change of the card rebuilds invalid allocations: this one is valid.
		expect(await processRemote(line("other", 10, "PADARIA"), target)).toBe("imported");
		expect((await installments("closing-day-card")).map(row => row.statementDate)).toEqual([
			"2026-04-15",
			"2026-04-15",
		]);
		expect(await pendingItems("closing-day-card")).toEqual([]);
	});
	test("a purchase the bank repeats on another bill links to the entry already claimed in the run", async () => {
		const { line, target } = await ruleCard("repeated-card");
		const day = { date: "2026-04-15", purchaseDate: "2026-04-15" };
		const later = { closingDate: "2026-05-15", dueDate: "2026-05-22", id: "repeated-later" };
		const next = normalizeTransaction(
			{
				accountId: target.remoteAccountId,
				amount: 214.9,
				billId: later.id,
				description: "POSTO",
				id: "repeated-card-next",
				provider: "POLP",
				...day,
			},
			true,
			[later],
		);
		expect(await processRemote(next, target)).toBe("imported");
		const context: RecordContext = { claimed: new Set(), twins: [] };
		expect(await processRemote(next, target, "owner", context)).toBe("unchanged");
		expect(context.claimed.size).toBe(1);
		expect(await processRemote(line("first", 214.9, "POSTO", day), target, "owner", context)).toBe(
			"linked",
		);
		expect(await installments("repeated-card")).toHaveLength(1);
		// Two identical records on one bill are still two purchases.
		expect(await processRemote(line("second", 214.9, "POSTO", day), target, "owner", context)).toBe(
			"imported",
		);
		expect(await installments("repeated-card")).toHaveLength(2);
	});
	const installments = (card: string) =>
		sql.queryRaw<{ statementDate: string }>(
			`SELECT s."statementDate"::text FROM "CreditInstallmentRecord" i JOIN "CreditPurchaseRecord" p ON p."id"=i."purchaseId" JOIN "CreditCardStatement" s ON s."id"=i."statementId" WHERE p."creditCardId"=$1 ORDER BY i."number"`,
			[card],
		);
	const pendingItems = (card: string) =>
		sql.queryRaw<{ description: string }>(
			`SELECT i."description" FROM "CreditCardImportItem" i JOIN "CreditCardImport" b ON b."id"=i."creditCardImportId" WHERE b."creditCardId"=$1 AND b."status"='PENDING'`,
			[card],
		);

	/** A 4x R$ 50,00 purchase already on the card, with the anticipation and the refund the test registers on it. */
	async function registeredCard(
		name: string,
		registered: { anticipation?: boolean; refund?: { date: string; externalId?: string } },
	) {
		const card = await ruleCard(name);
		const { mutateCreditBook } = await import("~/modules/creditCards/application/normalized-credit-book");
		const finance = await import("@zaimu/finance/credit-book");
		await sql.withRawTransaction(() =>
			mutateCreditBook("owner", name, book => {
				const purchase = finance.newBookPurchase(book, {
					description: "ZP *OLX VENDEDOR",
					installments: 4,
					purchaseDate: "2026-04-04",
					storeName: "OLX",
					totalAmount: 200,
				});
				if (registered.anticipation)
					finance.anticipateBookInstallments(book, purchase.id, {
						anticipationDate: "2026-04-04",
						installmentNumbers: [2, 3, 4],
					});
				if (registered.refund)
					finance.addBookRefund(book, purchase.id, {
						amount: 200,
						creditDate: registered.refund.date,
						policy: "KEEP_INSTALLMENTS",
					}).externalId = registered.refund.externalId ?? null;
			}),
		);
		const store = { counterpartyName: "OLX", counterpartyTaxId: "12345678000195" };
		return {
			...card,
			anticipations: () =>
				sql.queryRaw<{
					installments: { number: number; statementDate: string }[];
					refundId: string | null;
				}>(
					`SELECT a."installments", a."refundId" FROM "CreditAnticipationRecord" a JOIN "CreditPurchaseRecord" p ON p."id"=a."purchaseId" WHERE p."creditCardId"=$1`,
					[name],
				),
			credit: (id: string, date: string) =>
				processRemote(
					card.line(id, -200, "ZP *OLX VENDEDOR", { date, purchaseDate: date, ...store }),
					card.target,
				),
			parts: async () => {
				for (const number of [1, 2, 3, 4])
					await processRemote(
						card.line(`part-${number}`, 50, "ZP *OLX VENDEDOR", {
							installmentNumber: number,
							totalInstallments: 4,
							...store,
						}),
						card.target,
					);
			},
			refunds: () =>
				sql.queryRaw<{ date: string; externalId: string | null; id: string }>(
					`SELECT f."id", f."creditDate"::text AS "date", f."externalId" FROM "CreditRefundRecord" f JOIN "CreditPurchaseRecord" p ON p."id"=f."purchaseId" WHERE p."creditCardId"=$1 ORDER BY f."creditDate"`,
					[name],
				),
			unsettled: () =>
				sql.queryRaw(
					`SELECT "identity" FROM "BankSyncRecord" WHERE "remoteAccountId"=$1 AND "state"<>'APPLIED'`,
					[card.target.remoteAccountId],
				),
		};
	}
	const moved = Array.from({ length: 4 }, () => ({ statementDate: "2026-04-15" }));

	test("a refund the invoice file registered on another day is linked, even when its CNPJ is shared", async () => {
		const { resolveStore } = await import("~/modules/stores/application/resolve-store");
		const card = await registeredCard("file-refund-card", {
			anticipation: true,
			refund: { date: "2026-04-07", externalId: "credit-card:v1:file-refund" },
		});
		const taxId = "12345678000195";
		for (const name of ["OLX", "Amazon", "Mercado Livre"]) {
			const store = await resolveStore("owner", name);
			await sql.executeRaw(
				`INSERT INTO "StoreTaxId" ("storeId","taxId","source") VALUES ($1,$2,'USER') ON CONFLICT DO NOTHING`,
				[store!.id, taxId],
			);
		}
		expect(await card.credit("back", "2026-04-08")).toBe("pending");
		const [draft] = await sql.queryRaw<{ id: string; storeName: string | null }>(
			`SELECT i."id", i."storeName" FROM "CreditCardImportItem" i JOIN "CreditCardImport" b ON b."id"=i."creditCardImportId" WHERE b."creditCardId"='file-refund-card'`,
		);
		expect(draft!.storeName).toBeNull();
		const { matchRefundStores } = await import("../application/refund-stores");
		const { itemsBySource } = await matchRefundStores(
			"owner",
			[draft!],
			["OLX", "Amazon", "Mercado Livre"].map(storeName => ({ id: storeName, storeName })),
		);
		expect([...itemsBySource].filter(([, ids]) => ids.length).map(([id]) => id)).toEqual(["OLX"]);
		expect(await card.settle()).toBe(1);
		const [refund, ...others] = await card.refunds();
		expect(others).toEqual([]);
		// The file identity stays, so importing the invoice again recognizes it.
		expect(refund).toMatchObject({ date: "2026-04-07", externalId: "credit-card:v1:file-refund" });
		expect(
			await sql.queryRaw(
				`SELECT "localKind","localId","state" FROM "BankSyncRecord" WHERE "identity"='polp:file-refund-card-back'`,
			),
		).toEqual([{ localId: refund!.id, localKind: "REFUND", state: "APPLIED" }]);
		expect(await card.credit("back", "2026-04-08")).toBe("unchanged");
		// Another bank record of the same value is another credit, never the one already linked.
		expect(await card.credit("twin", "2026-04-09")).toBe("pending");
		expect(await card.settle()).toBe(0);
		expect(await card.refunds()).toHaveLength(1);
	});
	test("a refund arriving after a registered anticipation is booked once and moves nothing", async () => {
		const card = await registeredCard("ahead-only-card", { anticipation: true });
		expect(await card.credit("back", "2026-04-08")).toBe("pending");
		expect(await card.settle()).toBe(1);
		expect(await card.refunds()).toHaveLength(1);
		expect(await installments("ahead-only-card")).toEqual(moved);
		expect((await card.anticipations()).map(row => row.refundId)).toEqual([
			(await card.refunds())[0]!.id,
		]);
	});
	test("anticipated installments the bank lists after a registered anticipation belong to it", async () => {
		const card = await registeredCard("ahead-parts-card", { anticipation: true });
		await card.parts();
		await card.settle();
		expect(await card.unsettled()).toEqual([]);
		expect(await pendingItems("ahead-parts-card")).toEqual([]);
		expect(await installments("ahead-parts-card")).toEqual(moved);
		expect((await card.anticipations()).map(row => row.refundId)).toEqual([null]);
		expect(await card.refunds()).toEqual([]);
	});
	test("a file anticipation goes to the purchase that recorded it, not to an identical one", async () => {
		await registeredCard("twin-card", { anticipation: true });
		const { mutateCreditBook, readCreditBook } =
			await import("~/modules/creditCards/application/normalized-credit-book");
		const { newBookPurchase } = await import("@zaimu/finance/credit-book");
		await sql.withRawTransaction(() =>
			mutateCreditBook("owner", "twin-card", book => {
				newBookPurchase(book, {
					description: "ZP *OLX VENDEDOR",
					installments: 4,
					purchaseDate: "2026-04-04",
					storeName: "OLX",
					totalAmount: 200,
				});
			}),
		);
		await sql.executeRaw(`WITH b AS (INSERT INTO "CreditCardImport" ("id","userId","creditCardId","provider","fileName","statementDate","dueDate") VALUES ('twin-file','owner','twin-card','INTER','fatura.pdf','2026-04-15','2026-04-22') RETURNING "id")
   INSERT INTO "CreditCardImportItem" ("id","creditCardImportId","externalId","purchaseDate","description","totalAmount","installmentAmount","installments","currentInstallment") SELECT 'twin-item',"id",'twin-item','2026-04-04','ZP *OLX VENDEDOR [[anticipated:2:5000;3:5000;4:5000]]',200,50,4,2 FROM b`);
		const { normalizePendingCardImport } =
			await import("~/modules/credit-card-imports/application/import-service");
		await sql.withRawTransaction(() => normalizePendingCardImport("owner", "twin-file", "twin-card"));
		const [item] = await sql.queryRaw<{ purchaseId: string | null }>(
			`SELECT "reconciledCreditPurchaseId" AS "purchaseId" FROM "CreditCardImportItem" WHERE "id"='twin-item'`,
		);
		const { anticipations } = await readCreditBook("owner", "twin-card");
		expect(anticipations).toHaveLength(1);
		expect(item!.purchaseId).toBe(anticipations![0]!.purchaseId);
		await sql.executeRaw(`DELETE FROM "CreditCardImport" WHERE "id"='twin-file'`);
	});
	for (const [name, registered] of [
		["pair-anticipation", { anticipation: true }],
		["pair-refund", { refund: { date: "2026-04-07" } }],
		["pair-both", { anticipation: true, refund: { date: "2026-04-07" } }],
		["pair-none", {}],
	] as const)
		test(`an anticipation and its refund from the bank complete what the card already has: ${name}`, async () => {
			const card = await registeredCard(name, registered);
			await card.parts();
			await card.credit("back", "2026-04-08");
			await card.settle();
			expect(await card.unsettled()).toEqual([]);
			expect(await pendingItems(name)).toEqual([]);
			expect(await card.refunds()).toHaveLength(1);
			expect(await installments(name)).toEqual(moved);
			// One anticipation, whoever brought it, with the statements it came from and the credit it goes with.
			const [refund] = await card.refunds();
			const [anticipation, ...repeated] = await card.anticipations();
			expect(repeated).toEqual([]);
			expect(anticipation!.refundId).toBe(refund!.id);
			expect(anticipation!.installments.map(row => [row.number, row.statementDate])).toEqual([
				[2, "2026-05-15"],
				[3, "2026-06-15"],
				[4, "2026-07-15"],
			]);
			expect(await card.settle()).toBe(0);
		});

	test("installments the bank anticipated, without a refund, move to the statement as one anticipation", async () => {
		const { line, settle, target } = await ruleCard("ahead-card");
		const part = (number: number) =>
			line(`${number}`, 50, "LOJA ADIANTADA", { installmentNumber: number, totalInstallments: 4 });
		await processRemote(part(1), target);
		for (const number of [3, 4]) await processRemote(part(number), target);
		// A file import of the card keeps the column default, which is the text "[]" rather than a list.
		await sql.executeRaw(`WITH b AS (INSERT INTO "CreditCardImport" ("id","userId","creditCardId","provider","fileName","statementDate","dueDate") VALUES ('ahead-file','owner','ahead-card','INTER','fatura.pdf','2026-06-15','2026-06-22') RETURNING "id")
   INSERT INTO "CreditCardImportItem" ("id","creditCardImportId","externalId","purchaseDate","description","totalAmount","installmentAmount") SELECT 'ahead-file-item',"id",'ahead-file-item','2026-06-01','Compra de arquivo',10,10 FROM b`);
		expect(await settle()).toBe(1);
		await sql.executeRaw(`DELETE FROM "CreditCardImport" WHERE "id"='ahead-file'`);
		expect(await pendingItems("ahead-card")).toEqual([]);
		const rows = await installments("ahead-card");
		expect([rows[2]!.statementDate, rows[3]!.statementDate]).toEqual(["2026-04-15", "2026-04-15"]);
		expect(
			await sql.queryRaw(
				`SELECT ARRAY(SELECT (moved->>'number')::int FROM json_array_elements(a."installments") moved) AS "numbers", a."externalId" IS NOT NULL AS "identified" FROM "CreditAnticipationRecord" a JOIN "CreditPurchaseRecord" p ON p."id"=a."purchaseId" WHERE p."creditCardId"='ahead-card'`,
			),
		).toEqual([{ identified: true, numbers: [3, 4] }]);
		expect(rows[1]!.statementDate).not.toBe("2026-04-15");
		for (const number of [3, 4]) expect(await processRemote(part(number), target)).toBe("unchanged");
		expect(
			await sql.queryRaw(`SELECT 1 FROM "CreditPurchaseRecord" WHERE "creditCardId"='ahead-card'`),
		).toHaveLength(1);
	});
	test("an interest discount goes with the anticipated installments as a partial credit", async () => {
		const { line, settle, target } = await ruleCard("discount-card");
		const part = (number: number) =>
			line(`${number}`, 50, "LOJA COM DESCONTO", { installmentNumber: number, totalInstallments: 4 });
		await processRemote(part(1), target);
		for (const number of [3, 4]) await processRemote(part(number), target);
		await processRemote(line("off", -5.71, "AMORTIZACAO DE JUROS"), target);
		expect(await settle()).toBe(1);
		expect(await pendingItems("discount-card")).toEqual([]);
		const rows = await installments("discount-card");
		expect([rows[2]!.statementDate, rows[3]!.statementDate]).toEqual(["2026-04-15", "2026-04-15"]);
		const refunds = await sql.queryRaw<{ amount: string }>(
			`SELECT f."amount"::text FROM "CreditRefundRecord" f JOIN "CreditPurchaseRecord" p ON p."id"=f."purchaseId" WHERE p."creditCardId"='discount-card'`,
		);
		expect(refunds.map(row => Number(row.amount))).toEqual([5.71]);
		for (const number of [3, 4]) expect(await processRemote(part(number), target)).toBe("unchanged");
	});
	test("installments not billed yet stay apart when only another merchant has a large credit", async () => {
		const { settle, target } = await ruleCard("future-card");
		const unbilled = (id: string, amount: number, description: string, changes = {}) =>
			normalizeTransaction(
				{
					accountId: target.remoteAccountId,
					amount,
					date: "2026-04-04",
					description,
					id: `future-${id}`,
					provider: "POLP",
					purchaseDate: "2026-04-04",
					...changes,
				},
				true,
			);
		for (const number of [2, 3, 4])
			await processRemote(
				unbilled(`${number}`, 50, "LOJA PARCELADA", {
					installmentNumber: number,
					totalInstallments: 4,
				}),
				target,
			);
		await processRemote(unbilled("other", -900, "OUTRA EMPRESA"), target);
		// Same merchant, but neither the sum of the installments nor the purchase total.
		await processRemote(unbilled("partial", -172.35, "LOJA PARCELADA"), target);
		expect(await settle()).toBe(0);
		expect(await pendingItems("future-card")).toHaveLength(5);
	});
	test("statement summaries and empty lines are ignored, and taxes become charges", async () => {
		const { line, target } = await ruleCard("kinds-card");
		for (const [id, amount, description] of [
			["balance", 500, "Saldo anterior"],
			["total", 500, "Total da fatura"],
			["zero", 0, "Compra zerada"],
			["points", -30, "Resgate pontos"],
		] as const)
			expect(await processRemote(line(id, amount, description), target)).toBe("unchanged");
		expect(await processRemote(line("tax", 3.5, "IOF compra internacional"), target)).toBe("imported");
		expect(
			await sql.queryRaw(`SELECT 1 FROM "CreditPurchaseRecord" WHERE "creditCardId"='kinds-card'`),
		).toHaveLength(0);
		expect(
			await sql.queryRaw(
				`SELECT 1 FROM "CreditStatementCharge" c JOIN "CreditCardStatement" s ON s."id"=c."statementId" WHERE s."creditCardId"='kinds-card'`,
			),
		).toHaveLength(1);
	});
	test("a changed plan of a registered purchase waits for review instead of doubling the debt", async () => {
		const { line, target } = await ruleCard("replan-card");
		await processRemote(line("cash", 600, "NOTEBOOKSTORE CENTRO"), target);
		expect(
			await processRemote(
				line("plan", 60, "NOTEBOOKSTORE PARCELADO", { installmentNumber: 1, totalInstallments: 12 }),
				target,
			),
		).toBe("pending");
		expect(
			await sql.queryRaw(`SELECT 1 FROM "CreditPurchaseRecord" WHERE "creditCardId"='replan-card'`),
		).toHaveLength(1);
	});
	test("movements between the user's accounts and invoices paid elsewhere follow the statement rules", async () => {
		await sql.executeRaw(`WITH inserted_accounts AS (INSERT INTO "FinancialAccount" ("id","userId","type") VALUES ('pair-account','owner','CHECKING') RETURNING "id") INSERT INTO "FinancialAccountAsset" ("financialAccountId","assetCode","balance") VALUES ('pair-account','BRL',0);
   INSERT INTO "BankSyncConnection" ("id","userId","provider","externalId","bankName","status","remoteAccounts") VALUES ('pair-connection','owner','POLP','pair-item','Bank','AUTHORISED','[]');
   INSERT INTO "BankSyncBinding" ("id","connectionId","remoteAccountId","financialAccountId") VALUES ('pair-binding','pair-connection','remote-pair','pair-account');
   WITH inserted_accounts AS (INSERT INTO "FinancialAccount" ("id","userId","type") VALUES ('paid-card-account','owner','CREDIT_CARD') RETURNING "id") INSERT INTO "FinancialAccountAsset" ("financialAccountId","assetCode","balance") VALUES ('paid-card-account','BRL',0);
   INSERT INTO "CreditCard" ("id","financialAccountId","creditLimit","dueDay","statementDay") VALUES ('paid-card','paid-card-account',1000,10,1);
   INSERT INTO "Transaction" ("id","userId","amount","date","type","originFinancialAccountId","paymentCreditCardId") VALUES ('paid-invoice','owner',321.09,'2026-05-09','EXPENSE','pair-account','paid-card');`);
		const other = {
			...binding,
			financialAccountId: "pair-account",
			id: "pair-binding",
			remoteAccountId: "remote-pair",
		};
		expect(await processRemote(remote("out", { amount: -777.77, date: "2026-05-09" }))).toBe("imported");
		// Movements between the user's accounts are imported directly so transfer suggestions appear on saved transactions.
		expect(
			await processRemote(
				remote("in", { accountId: "remote-pair", amount: 777.77, date: "2026-05-09" }),
				other,
			),
		).toBe("imported");
		expect(
			await processRemote(
				remote("in", { accountId: "remote-pair", amount: 777.77, date: "2026-05-09" }),
				other,
			),
		).toBe("unchanged");
		expect(
			await processRemote(
				remote("bill", {
					amount: -321.09,
					date: "2026-05-09",
					description: "Pagamento de fatura Cartão Pago",
				}),
			),
		).toBe("linked");
		expect(await processRemote(remote("nothing", { amount: 0 }))).toBe("unchanged");
		expect(
			await sql.queryRaw(
				`SELECT 1 FROM "Transaction" WHERE "userId"='owner' AND "amount" IN (321.09, 0)`,
			),
		).toHaveLength(1);
	});
	test("renaming a store updates synced entries without making them look edited by the user", async () => {
		const { editStore } = await import("~/modules/stores/application/store-proposals");
		const { resolveStore } = await import("~/modules/stores/application/resolve-store");
		await sql.executeRaw(
			`INSERT INTO "user" ("id","email","name","role") VALUES ('store-admin','store-admin@example.test','Admin','ADMIN')`,
		);
		const entry = (amount: number) =>
			remote("rename-1", {
				amount,
				counterpartyName: "Loja Verde",
				counterpartyTaxId: "12ABC34501DE35",
				date: "2026-03-03",
				description: "Compra verde",
			});
		expect(await processRemote(entry(-77.01))).toBe("imported");
		const draftOf = async () =>
			sql.queryRaw<{ amount: string; state: string; storeName: string }>(
				`SELECT t."amount"::float8::text AS "amount", r."state", t."storeName" FROM "BankSyncRecord" r JOIN "Transaction" t ON t."id"=r."localId" WHERE r."identity"='polp:rename-1'`,
			);
		const store = (await resolveStore("owner", "Loja Verde"))!;
		await editStore("store-admin", store.id, "UPDATE", { name: "Verde Store" });
		expect(await draftOf()).toEqual([{ amount: "77.01", state: "APPLIED", storeName: "Verde Store" }]);
		// The bank corrects the value: still applied directly, and the store keeps its new name.
		expect(await processRemote(entry(-78.02))).toBe("imported");
		expect(await draftOf()).toEqual([{ amount: "78.02", state: "APPLIED", storeName: "Verde Store" }]);
	});
	test("the CNPJ backfill reads the history again and only links stores", async () => {
		const { applyStoreTaxIds, readStoreTaxIds } = await import("../application/backfill-store-tax-ids");
		const { resolveStore } = await import("~/modules/stores/application/resolve-store");
		// Read before CNPJs existed: one entry keeps the bank's name, the other had its store changed by the user.
		const old = (id: string, amount: number, counterpartyName: string) =>
			remote(id, { amount, counterpartyName, date: "2026-04-04", description: `Antiga ${id}` });
		await processRemote(old("old-named", -91.01, "Loja Antiga"));
		await processRemote(old("old-chosen", -91.02, "Razao Social SA"));
		await resolveStore("owner", "Loja Antiga");
		await resolveStore("owner", "Loja Bonita");
		await sql.executeRaw(
			`UPDATE "Transaction" SET "storeName"='Loja Bonita' WHERE "id"=(SELECT "localId" FROM "BankSyncRecord" WHERE "identity"='polp:old-chosen')`,
		);
		const entries = () =>
			sql.queryRaw(
				`SELECT to_jsonb(t) AS "row" FROM "Transaction" t JOIN "BankSyncRecord" r ON r."localId"=t."id" WHERE r."identity" LIKE 'polp:old-%' ORDER BY t."id"`,
			);
		const before = await entries();
		const transaction = (id: string, amount: string, tax_id: string) => ({
			...accountTransaction(id, amount),
			counterparty: { alias: null, name: "Qualquer", tax_id },
		});
		const blocked = globalThis.fetch;
		globalThis.fetch = polpMock(({ path }) =>
			path === "/accounts/remote/transactions"
				? Response.json({
						data: [
							transaction("old-named", "91.01", "45.723.174/0001-10"),
							transaction("old-chosen", "91.02", "33.000.167/0001-01"),
							transaction("old-unknown", "5.00", "529.982.247-25"),
						],
						meta: {},
					})
				: null,
		);
		try {
			await sql.executeRaw(
				`DELETE FROM "BankSyncBinding" WHERE "remoteAccountId"='remote';
				 INSERT INTO "BankSyncConnection" ("id","userId","provider","externalId","bankName","status","remoteAccounts") VALUES ('backfill','owner','POLP','backfill-item','Bank','AUTHORISED','[]');
				 INSERT INTO "BankSyncBinding" ("id","connectionId","remoteAccountId","financialAccountId") VALUES ('backfill-binding','backfill','remote','account')`,
			);
			const readings = (await readStoreTaxIds("owner")).filter(
				reading => reading.remoteAccountId === "remote",
			);
			expect(readings).toHaveLength(1);
			expect(readings[0]).toMatchObject({ failedAccounts: 0, transactions: 3 });
			expect(readings[0].taxIds.size).toBe(2);
			expect((await applyStoreTaxIds(readings)).records).toBe(2);
			expect((await applyStoreTaxIds(readings)).records).toBe(0);
		} finally {
			globalThis.fetch = blocked;
		}
		expect(
			await sql.queryRaw(
				`SELECT s."name", t."source" FROM "StoreTaxId" t JOIN "Store" s ON s."id"=t."storeId" WHERE t."taxId" IN ('45723174000110','33000167000101') ORDER BY s."name"`,
			),
		).toEqual([
			{ name: "Loja Antiga", source: "AUTO" },
			{ name: "Loja Bonita", source: "USER" },
		]);
		expect(await entries()).toEqual(before);
	});
	test("an entry that outlived its record is linked again instead of imported twice", async () => {
		await sql.executeRaw(
			`WITH inserted AS (INSERT INTO "FinancialAccount" ("id","userId","type") VALUES ('position-account','owner','CHECKING') RETURNING "id") INSERT INTO "FinancialAccountAsset" ("financialAccountId","assetCode","balance") SELECT "id",'BRL',0 FROM inserted;
			 INSERT INTO "BankSyncConnection" ("id","userId","provider","externalId","bankName","status","remoteAccounts") VALUES ('position','owner','POLP','position-item','Bank','AUTHORISED','[]');
			 INSERT INTO "BankSyncBinding" ("id","connectionId","remoteAccountId","financialAccountId") VALUES ('position-binding','position','position-item-account','position-account')`,
		);
		const target = {
			...binding,
			connectionId: "position",
			financialAccountId: "position-account",
			id: "position-binding",
			remoteAccountId: "position-item-account",
		};
		const input = remote("outlived", { accountId: "position-item-account", date: "2026-06-09" });
		expect(await processRemote(input, target)).toBe("imported");
		await sql.executeRaw(
			`DELETE FROM "BankSyncIdentity" WHERE "remoteAccountId"='position-item-account';
			 DELETE FROM "BankSyncRecord" WHERE "remoteAccountId"='position-item-account';
			 UPDATE "Transaction" SET "amount"=90 WHERE "originFinancialAccountId"='position-account'`,
		);
		expect(await processRemote(input, target)).toBe("linked");
		expect(await processRemote(input, target)).toBe("unchanged");
		expect(
			await sql.queryRaw(
				`SELECT "amount"::float AS "amount" FROM "Transaction" WHERE "originFinancialAccountId"='position-account'`,
			),
		).toEqual([{ amount: 90 }]);
	});
	test("the balance checkpoint takes the reading day's yield out of the bank's balance", async () => {
		await sql.executeRaw(
			`INSERT INTO "FinancialAccountYield" ("id","financialAccountId","date","amount","kind","origin","assetCode") VALUES ('position-yield','position-account','2026-06-10',0.31,'MANUAL','USER','BRL')`,
		);
		const previousFetch = globalThis.fetch;
		globalThis.fetch = polpMock(request => {
			if (/^\/accounts\/[^/]+\/transactions$/.test(request.path))
				return Response.json({ data: [], meta: {} });
			if (request.path !== "/accounts/position-item-account") return null;
			return Response.json({
				data: {
					balance: {
						available_amount: { amount: "141.23", currency: "BRL" },
						update_date_time: "2026-06-10T15:00:00Z",
					},
				},
			});
		});
		try {
			const { handleBankSyncSync } = await import("../application/sync");
			const { runId } = await startSync("owner", true);
			await handleBankSyncSync(syncEvent(runId!));
		} finally {
			globalThis.fetch = previousFetch;
		}
		expect(
			await sql.queryRaw(
				`SELECT "date"::text AS "date", "balance"::float AS "balance" FROM "BalanceAdjustment" WHERE "financialAccountId"='position-account'`,
			),
		).toEqual([{ balance: 140.92, date: "2026-06-09" }]);
	}, 120000);

	test("a Brazilian card links its international purchase IOF and settles both refunds by the fee", async () => {
		const { line, settle, target } = await ruleCard("iof-match-card");
		await sql.executeRaw(
			`UPDATE "FinancialAccount" SET "countryCode"='BR' WHERE "id"='iof-match-card-account'`,
		);
		const store = { counterpartyName: "Stary Pte. Ltd.", counterpartyTaxId: "11222333000181" };
		expect(
			await processRemote(
				line("purchase", 38.52, "STARY PTE. LTD.", {
					...store,
					date: "2026-04-04",
					purchaseDate: "2026-04-04",
				}),
				target,
			),
		).toBe("imported");
		expect(
			await processRemote(
				line("iof", 1.35, "IOF de compra internacional", {
					date: "2026-04-05",
					purchaseDate: "2026-04-05",
				}),
				target,
			),
		).toBe("imported");
		expect(await settle()).toBe(1);
		const [purchase] = await sql.queryRaw<{
			fees: { amount: number; name: string; type: string }[];
			totalAmount: string;
		}>(
			`SELECT "fees","totalAmount"::text AS "totalAmount" FROM "CreditPurchaseRecord" WHERE "creditCardId"='iof-match-card'`,
		);
		// The bank's description gives way to the name the seeded rule defines.
		expect(purchase?.fees).toEqual([{ amount: 1.35, name: "IOF", type: "FIXED" }]);
		expect(Number(purchase?.totalAmount)).toBe(39.87);
		expect(
			await sql.queryRaw(
				`SELECT 1 FROM "CreditStatementCharge" c JOIN "CreditCardStatement" s ON s."id"=c."statementId" WHERE s."creditCardId"='iof-match-card' AND c."description"='IOF de compra internacional'`,
			),
		).toHaveLength(0);
		expect(
			await processRemote(
				line("refund", -38.52, "ESTORNO STARY", {
					...store,
					date: "2026-04-20",
					purchaseDate: "2026-04-20",
				}),
				target,
			),
		).toBe("pending");
		expect(
			await processRemote(
				line("iof-refund", -1.35, "ESTORNO IOF DE COMPRA INTERNACIONAL", {
					date: "2026-04-20",
					purchaseDate: "2026-04-20",
				}),
				target,
			),
		).toBe("pending");
		expect(await settle()).toBe(2);
		expect(await pendingItems("iof-match-card")).toEqual([]);
		const refunds = await sql.queryRaw<{ amount: string; description: string }>(
			`SELECT r."amount"::text AS "amount", p."description" FROM "CreditRefundRecord" r JOIN "CreditPurchaseRecord" p ON p."id"=r."purchaseId" WHERE p."creditCardId"='iof-match-card' ORDER BY r."amount"`,
		);
		expect(refunds.map(row => Number(row.amount))).toEqual([1.35, 38.52]);
	});
	test("a card outside Brazil keeps the same IOF line as a plain charge", async () => {
		const { line, settle, target } = await ruleCard("usa-iof-card");
		await sql.executeRaw(
			`UPDATE "FinancialAccount" SET "countryCode"='US' WHERE "id"='usa-iof-card-account'`,
		);
		expect(
			await processRemote(
				line("purchase", 49.99, "FOREIGN SHOP", { date: "2026-04-04", purchaseDate: "2026-04-04" }),
				target,
			),
		).toBe("imported");
		expect(
			await processRemote(
				line("iof", 1.75, "IOF de compra internacional", {
					date: "2026-04-05",
					purchaseDate: "2026-04-05",
				}),
				target,
			),
		).toBe("imported");
		expect(await settle()).toBe(0);
		const [purchase] = await sql.queryRaw<{ fees: unknown }>(
			`SELECT "fees" FROM "CreditPurchaseRecord" WHERE "creditCardId"='usa-iof-card'`,
		);
		expect(purchase?.fees).toEqual([]);
		expect(
			await sql.queryRaw(
				`SELECT 1 FROM "CreditStatementCharge" c JOIN "CreditCardStatement" s ON s."id"=c."statementId" WHERE s."creditCardId"='usa-iof-card' AND c."description"='IOF de compra internacional'`,
			),
		).toHaveLength(1);
	});
	test("a purchase titled IOF is a tax line too: linked when alone, left alone when it competes", async () => {
		const { line, settle, target } = await ruleCard("iof-purchase-card");
		await sql.executeRaw(
			`UPDATE "FinancialAccount" SET "countryCode"='BR' WHERE "id"='iof-purchase-card-account'`,
		);
		const { mutateCreditBook } = await import("~/modules/creditCards/application/normalized-credit-book");
		const { newBookPurchase } = await import("@zaimu/finance/credit-book");
		const titled = (totalAmount: number) =>
			mutateCreditBook("owner", "iof-purchase-card", book => {
				newBookPurchase(book, {
					description: "IOF COMPRA INTERNACIONAL",
					installments: 1,
					purchaseDate: "2026-04-04",
					totalAmount,
				});
			});
		await processRemote(line("alone", 100, "LOJA A"), target);
		await titled(3.5);
		await processRemote(line("disputed", 60.85, "LOJA B"), target);
		await titled(2.13);
		await processRemote(line("tax", 2.13, "IOF COMPRA INTERNACIONAL"), target);
		expect(await settle()).toBe(1);
		expect(
			await sql.queryRaw(
				`SELECT "description","totalAmount"::float AS "total" FROM "CreditPurchaseRecord" WHERE "creditCardId"='iof-purchase-card' ORDER BY "totalAmount"`,
			),
		).toEqual([
			{ description: "IOF COMPRA INTERNACIONAL", total: 2.13 },
			{ description: "LOJA B", total: 60.85 },
			{ description: "LOJA A", total: 103.5 },
		]);
	});
	test("a bank IOF manually associated as a fee takes the rule name, binds its identity and never returns to review", async () => {
		const { line, target } = await ruleCard("manual-iof-card");
		await sql.executeRaw(
			`UPDATE "FinancialAccount" SET "countryCode"='BR' WHERE "id"='manual-iof-card-account'`,
		);
		const missingBill = { billId: undefined, date: "2026-04-04", purchaseDate: "2026-04-04" };
		expect(await processRemote(line("purchase", 38.39, "STARY PTE. LTD.", missingBill), target)).toBe(
			"pending",
		);
		const iof = line("iof", 1.34, "IOF de compra internacional", missingBill);
		expect(await processRemote(iof, target)).toBe("pending");
		const pending = await sql.queryRaw<{
			creditCardImportId: string;
			description: string;
			externalId: string;
			id: string;
		}>(
			`SELECT i."id", i."creditCardImportId", i."externalId", i."description" FROM "CreditCardImportItem" i JOIN "CreditCardImport" b ON b."id"=i."creditCardImportId" WHERE b."creditCardId"='manual-iof-card' AND b."status"='PENDING' ORDER BY i."description"`,
		);
		expect(pending.map(item => item.description)).toEqual([
			"IOF de compra internacional",
			"STARY PTE. LTD.",
		]);
		const feeItem = pending[0]!;
		const purchaseItem = pending[1]!;
		await sql.executeRaw(`UPDATE "CreditCardImportItem" SET "metadataMissing"='[]'::json WHERE "id"=$1`, [
			purchaseItem.id,
		]);
		const { associateImportedTax } =
			await import("~/modules/credit-card-imports/application/associate-import-tax");
		await associateImportedTax("owner", feeItem.creditCardImportId, feeItem.id, purchaseItem.id, {
			name: "IOF de compra internacional",
			resolvedMetadata: ["calendar"],
		});
		const { approveItems } = await import("~/modules/credit-card-imports/application/import-service");
		await approveItems("owner", purchaseItem.creditCardImportId, purchaseItem.id);
		const [purchase] = await sql.queryRaw<{
			fees: { amount: number; name: string; type: string }[];
			id: string;
			totalAmount: string;
		}>(
			`SELECT "id","fees","totalAmount"::text AS "totalAmount" FROM "CreditPurchaseRecord" WHERE "creditCardId"='manual-iof-card'`,
		);
		expect(purchase?.fees).toEqual([{ amount: 1.34, name: "IOF", type: "FIXED" }]);
		expect(Number(purchase?.totalAmount)).toBe(39.73);
		expect(
			await sql.queryRaw(
				`SELECT "externalId","purchaseId" FROM "CreditPurchaseImportIdentity" WHERE "externalId"=ANY($1::text[]) ORDER BY "externalId"`,
				[[feeItem.externalId, purchaseItem.externalId]],
			),
		).toEqual(
			[
				{ externalId: feeItem.externalId, purchaseId: purchase!.id },
				{ externalId: purchaseItem.externalId, purchaseId: purchase!.id },
			].toSorted((a, b) => a.externalId.localeCompare(b.externalId)),
		);
		const records = await sql.queryRaw<{
			description: string;
			localId: string | null;
			reviewItemId: string | null;
			state: string;
		}>(
			`SELECT "state","localId","reviewItemId","snapshot"->>'description' AS "description" FROM "BankSyncRecord" WHERE "userId"='owner' AND "remoteAccountId"=$1 ORDER BY "snapshot"->>'description'`,
			[target.remoteAccountId],
		);
		expect(records).toEqual([
			{
				description: "IOF de compra internacional",
				localId: null,
				reviewItemId: null,
				state: "DISCARDED",
			},
			{ description: "STARY PTE. LTD.", localId: purchase!.id, reviewItemId: null, state: "APPLIED" },
		]);
		expect(await pendingItems("manual-iof-card")).toEqual([]);
		expect(await processRemote(iof, target)).toBe("unchanged");
		expect(await pendingItems("manual-iof-card")).toEqual([]);
		expect(
			await sql.queryRaw<{ fees: unknown }>(`SELECT "fees" FROM "CreditPurchaseRecord" WHERE "id"=$1`, [
				purchase!.id,
			]),
		).toEqual([{ fees: [{ amount: 1.34, name: "IOF", type: "FIXED" }] }]);
	});
});
