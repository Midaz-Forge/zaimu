import { afterAll, beforeAll, describe, expect, mock, test } from "bun:test";
import { Elysia } from "elysia";
import { Client } from "pg";
import { closeDatabase, queryRaw } from "sql";
import { GlobalPlugin } from "~/shared/infra/elysia/global";
import contract from "../../../../../packages/sql/out/prisma/contract.json";
import { installContractFixture } from "../../../../../packages/sql/tests/contract-fixture";
import { requireFixtureUrl } from "../../../../../scripts/testing/fixture";

const url = requireFixtureUrl("DATABASE_TEST_URL");
let currentUser = "admin";
const enqueued: string[] = [];
mock.module("~/modules/auth", () => ({ requireUserId: async () => currentUser }));
const realRateJobs = await import("~/modules/reference-rates/application/reference-rate-jobs");
mock.module("~/modules/reference-rates/application/reference-rate-jobs", () => ({
	...realRateJobs,
	enqueueAccountYieldRecalculation: async (accountId: string) => {
		enqueued.push(accountId);
	},
}));

const { TaxesController } = await import("../TaxesController");
const app = new Elysia().use(GlobalPlugin).use(TaxesController);
const call = (method: string, path: string, body?: unknown) =>
	app.handle(
		new Request(`http://localhost${path}`, {
			body: body === undefined ? undefined : JSON.stringify(body),
			headers: { "content-type": "application/json" },
			method,
		}),
	);
const brackets = [{ rate: 15, upToDays: null }];

describe("tax administration", () => {
	beforeAll(async () => {
		const client = new Client({ connectionString: url });
		await client.connect();
		try {
			await installContractFixture(client, contract);
			await client.query("SET session_replication_role = replica");
			await client.query(
				`INSERT INTO "user" ("id","email","name","role","emailVerified") VALUES
				 ('admin','Admin.Boss@test.invalid','Admin','ADMIN',true),('owner','Owner.Root@test.invalid','Owner','OWNER',true),
				 ('plain','plain@test.invalid','Plain','USER',false),('u1','zed@test.invalid','Zed','USER',false),
				 ('u2','alice@test.invalid','Alice','USER',false),('owner2','Second.Owner@test.invalid','Segundo Dono','OWNER',true)`,
			);
			await client.query(
				`INSERT INTO "FinancialAccount" ("id","userId","type") VALUES
				 ('acc-check','plain','CHECKING'),('acc-card','plain','CREDIT_CARD'),('acc-save','plain','SAVINGS')`,
			);
		} finally {
			await client.end();
		}
	});
	afterAll(() => closeDatabase());

	test("create inserts the definition and version and recalculates only non-card accounts", async () => {
		currentUser = "admin";
		enqueued.length = 0;
		const response = await call("POST", "/admin/taxes", {
			applicationOrder: 1,
			brackets,
			name: "  IR  ",
		});
		expect(response.status).toBe(200);
		const { id } = (await response.json()) as { id: string };
		const definition = await queryRaw<{ isActive: boolean; name: string }>(
			'SELECT "name","isActive" FROM "taxDefinition" WHERE "id"=$1',
			[id],
		);
		expect(definition).toEqual([{ isActive: true, name: "IR" }]);
		expect(
			(await queryRaw('SELECT 1 FROM "taxDefinitionVersion" WHERE "taxDefinitionId"=$1', [id])).length,
		).toBe(1);
		expect([...enqueued].sort()).toEqual(["acc-check", "acc-save"]);
	});

	test("update renames in place, upserts the same-day version and 404s for unknown ids", async () => {
		currentUser = "admin";
		const created = (await (
			await call("POST", "/admin/taxes", { applicationOrder: 1, brackets, name: "CSLL" })
		).json()) as {
			id: string;
		};
		const updated = await call("PUT", `/admin/taxes/${created.id}`, {
			applicationOrder: 7,
			brackets,
			name: "CSLL 2",
		});
		expect(updated.status).toBe(200);
		expect(await queryRaw('SELECT "name" FROM "taxDefinition" WHERE "id"=$1', [created.id])).toEqual([
			{ name: "CSLL 2" },
		]);
		expect(
			await queryRaw(
				'SELECT "applicationOrder" FROM "taxDefinitionVersion" WHERE "taxDefinitionId"=$1',
				[created.id],
			),
		).toEqual([{ applicationOrder: 7 }]);
		expect(
			(await call("PUT", "/admin/taxes/missing", { applicationOrder: 1, brackets, name: "X" })).status,
		).toBe(404);
		expect((await call("PATCH", "/admin/taxes/missing", { isActive: false })).status).toBe(404);
		expect((await call("PATCH", `/admin/taxes/${created.id}`, { isActive: false })).status).toBe(200);
		expect(await queryRaw('SELECT "isActive" FROM "taxDefinition" WHERE "id"=$1', [created.id])).toEqual([
			{ isActive: false },
		]);
	});

	test("card tax rules are listed, editable by admins and validated", async () => {
		currentUser = "admin";
		await queryRaw(
			`INSERT INTO "CardTaxRule" ("id","countryCode","currency","code","name","ratePercent","descriptionPattern","isActive") VALUES ('seed-br','BR','BRL','IOF_INTERNATIONAL','IOF de compra internacional',3.5,'\\biof\\b',true) ON CONFLICT DO NOTHING`,
		);
		const rules = (await (await call("GET", "/admin/card-tax-rules")).json()) as {
			countryCode: string;
			id: string;
			ratePercent: number;
		}[];
		expect(rules.map(rule => rule.countryCode)).toContain("BR");
		const body = {
			code: "IOF_TEST",
			countryCode: "us",
			currency: "usd",
			descriptionPattern: "\\biof\\b",
			descriptionPosition: "STARTS",
			exclusionPattern: "parcel",
			exclusionPosition: "ENDS",
			feeName: " IOF ",
			name: "IOF teste",
			ratePercent: 2.5,
		};
		const created = await call("POST", "/admin/card-tax-rules", body);
		expect(created.status).toBe(200);
		const { id } = (await created.json()) as { id: string };
		expect(
			await queryRaw<{
				countryCode: string;
				currency: string;
				descriptionPosition: string;
				exclusionPosition: string;
				feeName: string | null;
				ratePercent: string;
			}>(
				'SELECT "countryCode","currency","descriptionPosition","exclusionPosition","feeName","ratePercent"::text AS "ratePercent" FROM "CardTaxRule" WHERE "id"=$1',
				[id],
			),
		).toEqual([
			{
				countryCode: "US",
				currency: "USD",
				descriptionPosition: "STARTS",
				exclusionPosition: "ENDS",
				feeName: "IOF",
				ratePercent: "2.5000",
			},
		]);
		expect((await call("POST", "/admin/card-tax-rules", body)).status).toBe(409);
		expect(
			(
				await call("PUT", `/admin/card-tax-rules/${id}`, {
					...body,
					descriptionPosition: "CONTAINS",
					exclusionPosition: "CONTAINS",
					feeName: "",
					ratePercent: 4,
				})
			).status,
		).toBe(200);
		expect(
			await queryRaw<{ feeName: string | null; ratePercent: string }>(
				'SELECT "feeName","ratePercent"::text AS "ratePercent" FROM "CardTaxRule" WHERE "id"=$1',
				[id],
			),
		).toEqual([{ feeName: null, ratePercent: "4.0000" }]);
		expect((await call("POST", "/admin/card-tax-rules", { ...body, feeName: "Imposto" })).status).toBe(
			400,
		);
		expect(
			(await call("POST", "/admin/card-tax-rules", { ...body, descriptionPosition: "MIDDLE" })).status,
		).toBe(422);
		expect(
			(await call("POST", "/admin/card-tax-rules", { ...body, descriptionPattern: "[" })).status,
		).toBe(400);
		expect((await call("POST", "/admin/card-tax-rules", { ...body, countryCode: "USA" })).status).toBe(
			422,
		);
		expect((await call("PUT", "/admin/card-tax-rules/missing", body)).status).toBe(404);
		expect((await call("PATCH", `/admin/card-tax-rules/${id}`, { isActive: false })).status).toBe(200);
		expect(
			await queryRaw<{ isActive: boolean }>('SELECT "isActive" FROM "CardTaxRule" WHERE "id"=$1', [id]),
		).toEqual([{ isActive: false }]);
		expect((await call("PATCH", "/admin/card-tax-rules/missing", { isActive: true })).status).toBe(404);
		currentUser = "plain";
		expect((await call("GET", "/admin/card-tax-rules")).status).toBe(403);
		currentUser = "admin";
	});
	test("user search is case-insensitive over email and name, ordered by email and admin only", async () => {
		currentUser = "admin";
		const list = async (query: string) =>
			(await (await call("GET", `/admin/users?${query}`)).json()) as {
				emailVerified: boolean;
				hasMore: boolean;
				items: {
					createdAt: string;
					email: string;
					emailVerified: boolean;
					id: string;
					name: string;
					role: string;
				}[];
				nextCursor: string | null;
			};
		const all = await list("");
		expect(all.hasMore).toBe(false);
		expect(all.items.map(row => row.email)).toEqual([
			"Admin.Boss@test.invalid",
			"alice@test.invalid",
			"Owner.Root@test.invalid",
			"plain@test.invalid",
			"Second.Owner@test.invalid",
			"zed@test.invalid",
		]);
		expect(all.items.find(row => row.id === "owner")).toMatchObject({
			email: "Owner.Root@test.invalid",
			emailVerified: true,
			name: "Owner",
			role: "OWNER",
		});
		expect(all.items.find(row => row.id === "plain")).toMatchObject({
			emailVerified: false,
			role: "USER",
		});
		expect(typeof all.items[0]?.createdAt).toBe("string");
		expect((await list("search=BOSS")).items.map(row => row.email)).toEqual(["Admin.Boss@test.invalid"]);
		expect((await list(`search=${encodeURIComponent("segundo")}`)).items.map(row => row.email)).toEqual([
			"Second.Owner@test.invalid",
		]);
		expect((await list("role=ADMIN")).items.map(row => row.email)).toEqual(["Admin.Boss@test.invalid"]);
		expect((await list("role=OWNER")).items.map(row => row.email)).toEqual([
			"Owner.Root@test.invalid",
			"Second.Owner@test.invalid",
		]);
		expect((await list("role=USER&search=plain")).items.map(row => row.email)).toEqual([
			"plain@test.invalid",
		]);
		currentUser = "owner";
		expect((await list("search=alice")).items.map(row => row.email)).toEqual(["alice@test.invalid"]);
		currentUser = "plain";
		expect((await call("GET", "/admin/users?search=boss")).status).toBe(403);
	});

	test("user listing paginates with a filter-bound cursor", async () => {
		currentUser = "admin";
		const first = (await (await call("GET", "/admin/users?limit=2")).json()) as {
			hasMore: boolean;
			items: { email: string }[];
			nextCursor: string | null;
		};
		expect(first.hasMore).toBe(true);
		expect(first.items.map(row => row.email)).toEqual(["Admin.Boss@test.invalid", "alice@test.invalid"]);
		expect(first.nextCursor).toBeTruthy();
		const second = (await (
			await call("GET", `/admin/users?limit=2&cursor=${encodeURIComponent(first.nextCursor!)}`)
		).json()) as { hasMore: boolean; items: { email: string }[]; nextCursor: string | null };
		expect(second.items.map(row => row.email)).toEqual(["Owner.Root@test.invalid", "plain@test.invalid"]);
		expect(second.hasMore).toBe(true);
		expect(
			(
				await call(
					"GET",
					`/admin/users?limit=2&search=alice&cursor=${encodeURIComponent(first.nextCursor!)}`,
				)
			).status,
		).toBe(400);
	});

	test("only the owner grants and removes admin, without changing owners", async () => {
		currentUser = "admin";
		expect((await call("POST", "/admin/users/u2/promote")).status).toBe(403);
		expect((await call("POST", "/admin/users/u2/demote")).status).toBe(403);
		currentUser = "plain";
		expect((await call("POST", "/admin/users/u2/promote")).status).toBe(403);
		currentUser = "owner";
		expect((await call("POST", "/admin/users/u2/promote")).status).toBe(200);
		expect(await queryRaw('SELECT "role" FROM "user" WHERE "id"=$1', ["u2"])).toEqual([
			{ role: "ADMIN" },
		]);
		expect((await call("POST", "/admin/users/u2/demote")).status).toBe(200);
		expect(await queryRaw('SELECT "role" FROM "user" WHERE "id"=$1', ["u2"])).toEqual([{ role: "USER" }]);
		expect((await call("POST", "/admin/users/admin/demote")).status).toBe(200);
		expect(await queryRaw('SELECT "role" FROM "user" WHERE "id"=$1', ["admin"])).toEqual([
			{ role: "USER" },
		]);
		expect((await call("POST", "/admin/users/owner2/demote")).status).toBe(400);
		expect((await call("POST", "/admin/users/owner2/promote")).status).toBe(400);
		expect(await queryRaw('SELECT "role" FROM "user" WHERE "id"=$1', ["owner2"])).toEqual([
			{ role: "OWNER" },
		]);
		expect((await call("POST", "/admin/users/missing/promote")).status).toBe(404);
		expect((await call("POST", "/admin/users/missing/demote")).status).toBe(404);
		// Restore the administrator used by the other suites.
		await queryRaw(`UPDATE "user" SET "role"='ADMIN' WHERE "id"='admin'`);
		currentUser = "admin";
	});
});
