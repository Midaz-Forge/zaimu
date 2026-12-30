import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { Client } from "pg";
import { ownView, type ViewContext } from "~/modules/auth/view-context";
import { closeDatabase, queryRaw, withRawTransaction } from "~/shared/infra/sql";
import { installContractFixture } from "../../../../../packages/sql/tests/contract-fixture";
import { requireFixtureUrl } from "../../../../../scripts/testing/fixture";
import { listTransactionsPage } from "../application/list-transactions-page";

const url = requireFixtureUrl("DATABASE_URL");
const owner = "stx-owner",
	viewer = "stx-viewer";
const sql = (path: string) => Bun.file(new URL(path, import.meta.url)).text();
const shared: ViewContext = {
	actorId: viewer,
	includeShared: true,
	key: `view:${owner}`,
	ownerIds: [viewer, owner],
};

const ids = async (view: ViewContext) =>
	(await listTransactionsPage(view.actorId, { endDate: "2026-01-31", startDate: "2026-01-01" }, view)).days
		.flatMap(day => day.transactions)
		.map(item => item as { access: string; id: string; ownerId: string; originName: string | null })
		.sort((a, b) => a.id.localeCompare(b.id));

beforeAll(async () => {
	const client = new Client({ connectionString: url });
	await client.connect();
	await installContractFixture(
		client,
		await Bun.file(
			new URL("../../../../../packages/sql/out/prisma/contract.json", import.meta.url),
		).json(),
	);
	for (const extension of ["pgcrypto", "pg_trgm", "unaccent"])
		await client.query(`CREATE EXTENSION IF NOT EXISTS ${extension} WITH SCHEMA public`);
	// The baseline migration (not the contract) creates the credit functions and views; reuse them verbatim, in file order.
	const baseline = await sql(
		"../../../../../packages/sql/migrations/app/20261103T0015_native_format_baseline/custom-objects.ts",
	);
	for (const [, statement] of baseline.matchAll(
		/`(CREATE (?:OR REPLACE FUNCTION public\.(?!zaimu_|cuid2)\w+|VIEW public\."(?!CreditEntry"|CreditConsumption")\w+" AS)[\s\S]*?)`,\n\t\t"/g,
	))
		await client.query(statement!);
	// A later migration dropped columns those two views expose and recreated them.
	await client.query(
		await sql(
			"../../../../../packages/sql/migrations/app/20261217T1421_drop_credit_purchase_fee_columns/credit-views.sql",
		),
	);
	await client.query(await sql("../../../../../packages/sql/scripts/account-transfer-guards.sql"));
	await client.query(await sql("../../../../../packages/sql/scripts/data-sharing.sql"));
	await client.end();
	for (const id of [owner, viewer])
		await queryRaw(
			`INSERT INTO "user" ("id","name","email","emailVerified","createdAt","updatedAt") VALUES ($1,$1,$2,true,now(),now())`,
			[id, `${id}@example.test`],
		);
	await queryRaw(
		`INSERT INTO "FinancialAccount" ("id","userId","name","type") VALUES ('stx-shared',$1,'Compartilhada','CHECKING'),('stx-private',$1,'Privada','CHECKING'),('stx-mine',$2,'Minha','CHECKING')`,
		[owner, viewer],
	);
	await queryRaw(
		`INSERT INTO "Transaction" ("id","userId","amount","date","type","originFinancialAccountId") VALUES ('stx-t-shared',$1,5,'2026-01-10','EXPENSE','stx-shared'),('stx-t-private',$1,6,'2026-01-11','EXPENSE','stx-private'),('stx-t-mine',$2,7,'2026-01-12','EXPENSE','stx-mine')`,
		[owner, viewer],
	);
	await queryRaw(
		`INSERT INTO "DataShare" ("id","ownerId","recipientId","status") VALUES ('stx-share',$1,$2,'ACCEPTED')`,
		[owner, viewer],
	);
	await queryRaw(
		`INSERT INTO "DataShareRule" ("id","shareId","scope","permission","entityType","entityId") VALUES ('stx-rule','stx-share','ENTITY','EDIT','FINANCIAL_ACCOUNT','stx-shared')`,
	);
});
afterAll(() => closeDatabase());

describe("shared transactions list", () => {
	test("own view is unchanged", async () => {
		const items = await ids(ownView(viewer));
		expect(items.map(item => [item.id, item.ownerId, item.access])).toEqual([
			["stx-t-mine", viewer, "OWNER"],
		]);
	});

	test("shared view adds shared rows with owner and access", async () => {
		const items = await ids(shared);
		expect(items.map(item => [item.id, item.ownerId, item.access])).toEqual([
			["stx-t-mine", viewer, "OWNER"],
			["stx-t-shared", owner, "EDIT"],
		]);
		expect(items.find(item => item.id === "stx-t-shared")?.originName).toBe("Compartilhada");
	});

	describe("search by account name", () => {
		const search = async (view: ViewContext, term: string) =>
			(
				await listTransactionsPage(
					view.actorId,
					{ endDate: "2026-01-31", search: term, startDate: "2026-01-01" },
					view,
				)
			).days
				.flatMap(day => day.transactions)
				.map(item => (item as { id: string }).id)
				.sort();

		beforeAll(async () => {
			await queryRaw(
				`INSERT INTO "FinancialAccount" ("id","userId","name","type","institutionAlias") VALUES ('stx-card-account',$1,'Cartão da Ana','CREDIT_CARD','Roxinho')`,
				[owner],
			);
			await queryRaw(
				`INSERT INTO "CreditCard" ("id","financialAccountId","creditLimit","statementDay","dueDay") VALUES ('stx-card','stx-card-account',1000,20,27)`,
			);
			await queryRaw(
				`INSERT INTO "CreditPurchaseRecord" ("id","userId","creditCardId","description","purchaseDate","totalAmount") VALUES ('stx-purchase',$1,'stx-card','Compra','2026-01-13',100)`,
				[owner],
			);
			await queryRaw(
				`INSERT INTO "DataShareRule" ("id","shareId","scope","permission","entityType","entityId") VALUES ('stx-card-rule','stx-share','ENTITY','EDIT','FINANCIAL_ACCOUNT','stx-card-account')`,
			);
			await queryRaw(
				`INSERT INTO "SharedAccountNickname" ("userId","financialAccountId","nickname") VALUES ($1,'stx-shared','Painhô'),($1,'stx-card-account','Mainha')`,
				[viewer],
			);
		});

		test("matches the nickname the user gave to a shared account or card", async () => {
			expect(await search(shared, "painho")).toEqual(["stx-t-shared"]);
			expect(await search(shared, "mainha")).toEqual(["stx-purchase"]);
		});

		test("still matches the original account name", async () => {
			expect(await search(shared, "compartilhada")).toEqual(["stx-t-shared"]);
		});

		test("never matches another user's nickname for the owner", async () => {
			expect(await search(ownView(owner), "painho")).toEqual([]);
			expect(await search(ownView(owner), "mainha")).toEqual([]);
		});

		test("matches the institution alias on credit purchases", async () => {
			expect(await search(ownView(owner), "roxinho")).toEqual(["stx-purchase"]);
		});
	});

	test("a transfer between people reports who created it, not the owner of the listed row", async () => {
		await queryRaw(`UPDATE "DataShareRule" SET "permission"='EDIT' WHERE "id"='stx-rule'`);
		const createPair = (actor: string, prefix: string) =>
			withRawTransaction(async () => {
				await queryRaw(`SELECT set_config('zaimu.request_user',$1,true)`, [actor]);
				await queryRaw(
					`INSERT INTO "Transaction" ("id","userId","amount","date","type","originFinancialAccountId","destinationFinancialAccountId","counterpartFinancialAccountId","counterpartTransactionId","linkedByUserId") VALUES
					 ($1||'-mine',$2,9,'2026-01-14','TRANSFER','stx-mine',NULL,'stx-shared',$1||'-theirs',$4),
					 ($1||'-theirs',$3,9,'2026-01-14','TRANSFER',NULL,'stx-shared','stx-mine',$1||'-mine',$4)`,
					[prefix, viewer, owner, actor],
				);
			});
		await createPair(viewer, "stx-pair");
		const listed = async () =>
			(
				await listTransactionsPage(viewer, { endDate: "2026-01-14", startDate: "2026-01-14" }, shared)
			).days
				.flatMap(day => day.transactions)
				.map(item => item as unknown as Record<string, unknown>);
		expect(await listed()).toMatchObject([
			{ createdByName: viewer, createdByUserId: viewer, id: "stx-pair-theirs", ownerId: owner },
		]);

		// Rows from before the column: the migration recovers the creator of pairs created in one step.
		await queryRaw(`UPDATE "Transaction" SET "createdByUserId"=NULL WHERE "id" LIKE 'stx-pair-%'`);
		expect((await listed())[0]).not.toHaveProperty("createdByUserId");
		await queryRaw(
			await sql("../../../../../packages/sql/migrations/app/20261228T2034_entry_creator/backfill.sql"),
		);
		expect((await listed())[0]?.createdByUserId).toBe(viewer);
		await queryRaw(`DELETE FROM "Transaction" WHERE "id" LIKE 'stx-pair-%'`);
	});

	describe("other side of a transfer between people", () => {
		const counterpart = async (view: ViewContext, id: string) => {
			const page = await listTransactionsPage(
				view.actorId,
				{ endDate: "2026-02-28", startDate: "2026-02-01" },
				view,
			);
			const item = page.days
				.flatMap(day => day.transactions)
				.find(transaction => (transaction as { id: string }).id === id) as
				| {
						counterpartAccountName?: string;
						counterpartAccountType?: string;
						counterpartOwnerName?: string;
				  }
				| undefined;
			return [item?.counterpartAccountName, item?.counterpartAccountType, item?.counterpartOwnerName];
		};

		beforeAll(async () => {
			await queryRaw(
				`INSERT INTO "Transaction" ("id","userId","amount","date","type","originFinancialAccountId","destinationFinancialAccountId","counterpartFinancialAccountId") VALUES
				('stx-x-shared',$1,5,'2026-02-10','TRANSFER',NULL,'stx-shared','stx-mine'),
				('stx-x-to-shared',$2,5,'2026-02-11','TRANSFER','stx-mine',NULL,'stx-shared'),
				('stx-x-to-private',$2,5,'2026-02-12','TRANSFER','stx-mine',NULL,'stx-private')`,
				[owner, viewer],
			);
		});

		test("names an account the viewer owns or received, whatever the view", async () => {
			const onlyOwner = { ...shared, ownerIds: [owner] };
			for (const view of [shared, onlyOwner])
				expect(await counterpart(view, "stx-x-shared")).toEqual(["Minha", "CHECKING", viewer]);
			for (const view of [shared, ownView(viewer)])
				expect(await counterpart(view, "stx-x-to-shared")).toEqual([
					"Compartilhada",
					"CHECKING",
					owner,
				]);
		});

		test("names only the person when the account is not shared", async () => {
			for (const view of [shared, ownView(viewer)])
				expect(await counterpart(view, "stx-x-to-private")).toEqual([undefined, undefined, owner]);
			expect(await counterpart(ownView(owner), "stx-x-shared")).toEqual([undefined, undefined, viewer]);
		});
	});

	test("an imported refund is synced even when its purchase is not on the page", async () => {
		await queryRaw(
			`INSERT INTO "FinancialAccount" ("id","userId","name","type") VALUES ('stx-refund-account',$1,'Cartão','CREDIT_CARD')`,
			[owner],
		);
		await queryRaw(
			`INSERT INTO "CreditCard" ("id","financialAccountId","creditLimit","statementDay","dueDay") VALUES ('stx-refund-card','stx-refund-account',1000,20,27)`,
		);
		await queryRaw(
			`INSERT INTO "CreditCardStatement" ("id","creditCardId","statementDate","dueDate") VALUES ('stx-refund-statement','stx-refund-card','2025-11-20','2025-11-27')`,
		);
		await queryRaw(
			`INSERT INTO "CreditPurchaseRecord" ("id","userId","creditCardId","description","purchaseDate","totalAmount") VALUES ('stx-refunded',$1,'stx-refund-card','Compra','2025-10-25',100)`,
			[owner],
		);
		await queryRaw(
			`INSERT INTO "CreditInstallmentPlan" ("purchaseId","number","amount") VALUES ('stx-refunded',1,100)`,
		);
		await queryRaw(
			`INSERT INTO "CreditRefundRecord" ("id","purchaseId","statementId","policy","amount","creditDate","externalId") VALUES
			 ('stx-refund-imported','stx-refunded','stx-refund-statement','KEEP_INSTALLMENTS',60,'2025-11-05','stx-refund-external'),
			 ('stx-refund-manual','stx-refunded','stx-refund-statement','KEEP_INSTALLMENTS',40,'2025-11-05',NULL)`,
		);
		const page = await listTransactionsPage(
			owner,
			{ endDate: "2025-11-30", startDate: "2025-11-01" },
			ownView(owner),
		);
		const synced = page.days
			.flatMap(day => day.transactions)
			.map(item => item as unknown as { id: string; isSynced?: boolean })
			.map(item => [item.id, item.isSynced] as const);
		expect(Object.fromEntries(synced)).toEqual({
			"stx-refund-imported": true,
			"stx-refund-manual": false,
		});
	});

	test("revoked share is excluded", async () => {
		await queryRaw(`UPDATE "DataShare" SET "status"='REVOKED' WHERE "id"='stx-share'`);
		expect((await ids(shared)).map(item => item.id)).toEqual(["stx-t-mine"]);
	});
});
