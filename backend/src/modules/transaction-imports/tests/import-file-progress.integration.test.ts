import { afterAll, beforeAll, describe, expect, mock, test } from "bun:test";
import { Client } from "pg";
import contract from "../../../../../packages/sql/out/prisma/contract.json";
import { installContractFixture } from "../../../../../packages/sql/tests/contract-fixture";
import { requireFixtureUrl } from "../../../../../scripts/testing/fixture";

const url = requireFixtureUrl("DATABASE_TEST_URL");
process.env.DATABASE_URL = url;
process.env.REDIS_URL = requireFixtureUrl("CACHE_TEST_REDIS_URL");

const published: { message: { aggregateId?: string; payload?: unknown }; userIds: string[] }[] = [];
mock.module("~/shared/infra/realtime", () => ({
	userEventBus: {
		publish: async (userIds: string[], message: { aggregateId?: string; payload?: unknown }) => {
			published.push({ message, userIds });
		},
	},
}));

const { handleImportFile, importFileProgress } = await import("../application/jobs");
const { pendingTransactionImportSummaries } = await import("../application/pending-import-summaries");

const user = "progress-user";
const job = (id: string) => ({ id, kind: "account" as const, scopeId: "progress-account", userId: user });

describe("import file progress pushes", () => {
	const client = new Client({ connectionString: url });
	beforeAll(async () => {
		await client.connect();
		await installContractFixture(client, contract);
		await client.query(
			`INSERT INTO "user" ("id","email","name") VALUES ($1,'progress@example.test','Teste')`,
			[user],
		);
		await client.query(
			`INSERT INTO "FinancialAccount" ("id","userId","name") VALUES ('progress-account',$1,'Conta'),('other-account',$1,'Outra')`,
			[user],
		);
		await client.query(
			`INSERT INTO "TransactionImport" ("id","userId","financialAccountId","provider","fileName") VALUES ('import-a',$1,'progress-account','INTER','a.pdf'),('import-b',$1,'other-account','INTER','b.pdf')`,
			[user],
		);
		await client.query(
			`INSERT INTO "TransactionImportItem" ("id","transactionImportId","amount","date","type") VALUES ('item-1','import-a',10,'2026-11-02','EXPENSE'),('item-2','import-a',20,'2026-11-05','INCOME'),('item-3','import-b',5,'2026-11-03','EXPENSE')`,
		);
		await client.query(
			`INSERT INTO "ImportFileJob" ("id","batchId","userId","kind","scopeId","ordinal","status","fileName","fileType","provider","importId","ignoredCount","error") VALUES
			 ('done','batch',$1,'account','progress-account',0,'SUCCEEDED','a.pdf','application/pdf','INTER','import-a',3,NULL),
			 ('synced','batch',$1,'account','progress-account',1,'SUCCEEDED','b.pdf','application/pdf','INTER',NULL,7,NULL),
			 ('failed','batch',$1,'account','progress-account',2,'FAILED','c.pdf','application/pdf','INTER',NULL,0,'Não foi possível processar o arquivo'),
			 ('running','batch',$1,'account','progress-account',3,'RUNNING','d.pdf','application/pdf','INTER',NULL,0,NULL)`,
			[user],
		);
	});
	afterAll(async () => {
		await client.query(`DELETE FROM "ImportFileJob" WHERE "userId"=$1`, [user]);
		await client.query(`DELETE FROM "user" WHERE "id"=$1`, [user]);
		await client.end();
		await (await import("~/shared/infra/sql")).closeDatabase();
	});

	test("a finished file carries its batch entry and the account's row of the pending list", async () => {
		const [listed] = (await pendingTransactionImportSummaries(user)).filter(
			row => row.financialAccountId === "progress-account",
		);
		expect(listed).toMatchObject({ id: "account:progress-account", pendingItemCount: 2 });
		expect(await importFileProgress(job("done"))).toEqual({
			file: {
				error: null,
				fileName: "a.pdf",
				ignoredCount: 3,
				importId: "import-a",
				index: 0,
				status: "SUCCEEDED",
				success: true,
			},
			summary: listed!,
		});
	});

	test("files without a pending import push no summary, and unfinished files push no data", async () => {
		expect(await importFileProgress(job("synced"))).toMatchObject({
			file: { importId: null, index: 1, status: "SUCCEEDED" },
			summary: null,
		});
		expect(await importFileProgress(job("failed"))).toEqual({
			file: {
				error: "Não foi possível processar o arquivo",
				fileName: "c.pdf",
				ignoredCount: 0,
				importId: null,
				index: 2,
				status: "FAILED",
				success: false,
			},
			summary: null,
		});
		expect(await importFileProgress(job("running"))).toBeUndefined();
	});

	test("the worker pushes the outcome of the file it processed", async () => {
		await client.query(
			`INSERT INTO "ImportFileJob" ("id","batchId","userId","kind","scopeId","ordinal","status","fileName","fileType","fileBytes","provider") VALUES ('broken','batch-2',$1,'account','other-account',0,'QUEUED','e.pdf','application/pdf',$2,'INTER')`,
			[user, Buffer.from("not a statement").toString("base64")],
		);
		await handleImportFile();
		expect(published.find(push => push.message.aggregateId === "batch-2")).toEqual({
			message: {
				aggregateId: "batch-2",
				aggregateType: "importBatch",
				eventType: "progress",
				payload: {
					file: {
						error: "Não foi possível processar o arquivo",
						fileName: "e.pdf",
						ignoredCount: 0,
						importId: null,
						index: 0,
						status: "FAILED",
						success: false,
					},
					summary: null,
				},
			},
			userIds: [user],
		} as never);
	});
});
