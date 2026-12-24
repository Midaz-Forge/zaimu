import { afterAll, beforeAll, describe, expect, mock, test } from "bun:test";
import { Client } from "pg";
import { closeDatabase } from "sql";
import { ownView } from "~/modules/auth/view-context";
import contract from "../../../../../packages/sql/out/prisma/contract.json";
import { installContractFixture } from "../../../../../packages/sql/tests/contract-fixture";
import { requireFixtureUrl } from "../../../../../scripts/testing/fixture";

const url = requireFixtureUrl("DATABASE_TEST_URL");
requireFixtureUrl("CACHE_TEST_REDIS_URL");
mock.module("~/modules/auth", () => ({
	assertDirectOwnership: async () => undefined,
	requireUserId: async () => "a",
}));

mock.module("~/modules/auth/session", () => ({ requireUserId: async () => "a" }));

const { listTagRows, ownerTagView } = await import("../infra/elysia/TagsController");

describe("tag catalog", () => {
	beforeAll(async () => {
		const client = new Client({ connectionString: url });
		await client.connect();
		try {
			await installContractFixture(client, contract);
			await client.query("CREATE EXTENSION IF NOT EXISTS unaccent");
			await client.query(
				`CREATE OR REPLACE FUNCTION public.normalize_search(value TEXT) RETURNS TEXT LANGUAGE SQL IMMUTABLE PARALLEL SAFE
				 RETURN lower(public.unaccent('public.unaccent', coalesce(value, '')))`,
			);
			await client.query("SET session_replication_role = replica");
			await client.query(
				`INSERT INTO "user" ("id","email","name","role") VALUES ('a','a@test.invalid','A','USER'),('b','b@test.invalid','B','USER'),('c','c@test.invalid','C','USER')`,
			);
			await client.query(
				`INSERT INTO "TagAssignment" ("id","userId","tag","entityType","entityId") VALUES
				 ('t1','a','Zebra','TRANSACTION','x1'),('t2','a','apple','TRANSACTION','x1'),('t3','a','Café Central','TRANSACTION','x2'),
				 ('t4','a','Apple','TRANSACTION','x3'),('t5','a','Banana','TRANSACTION','x3'),('t6','a','Zebra','TRANSACTION','x3'),
				 ('t7','b','Café Other','TRANSACTION','y1')`,
			);
			await client.query(
				`INSERT INTO "MonthlyBudget" ("id","userId","name","source","tag","amount","currency","startMonth","deletedAt") VALUES
				 ('m1','c','New','TAG','Card',1,'BRL','2026-01',NULL),('m2','c','Repeated','TAG','Card',1,'BRL','2026-02',NULL),
				 ('m3','c','Deleted','TAG','Gone',1,'BRL','2026-01',CURRENT_TIMESTAMP)`,
			);
			await client.query(
				`INSERT INTO "TagAssignment" ("id","userId","tag","entityType","entityId") VALUES ('t8','c','Rent','RECURRENCE','r1')`,
			);
		} finally {
			await client.end();
		}
	});
	afterAll(() => closeDatabase());

	const names = (rows: { name: string }[]) => rows.map(row => row.name);

	test("lists each text once, byte-wise (C collation), and isolates users", async () => {
		expect(names(await listTagRows(ownView("a"), "", undefined, 50))).toEqual([
			"Apple",
			"Banana",
			"Café Central",
			"Zebra",
			"apple",
		]);
	});

	test("includes tags created by a live budget or a recurrence", async () => {
		expect(names(await listTagRows(ownView("c"), "", undefined, 50))).toEqual(["Card", "Rent"]);
	});

	test("naming an owner keeps only that owner's tags", async () => {
		expect(names(await listTagRows(ownerTagView("a", "a"), "cafe", undefined, 50, "a"))).toEqual([
			"Café Central",
		]);
		// Without an accepted share there is nothing of the other user to list.
		expect(await listTagRows(ownerTagView("a", "b"), "", undefined, 50, "b")).toEqual([]);
	});

	test("search ignores case and accents", async () => {
		expect(names(await listTagRows(ownView("a"), "CAFE", undefined, 50))).toEqual(["Café Central"]);
		expect(names(await listTagRows(ownView("b"), "cafe", undefined, 50))).toEqual(["Café Other"]);
	});

	test("cursor continues after the previous text and respects the limit", async () => {
		expect(names(await listTagRows(ownView("a"), "", undefined, 2))).toEqual(["Apple", "Banana"]);
		expect(names(await listTagRows(ownView("a"), "", { id: "Apple", name: "Apple" }, 2))).toEqual([
			"Banana",
			"Café Central",
		]);
		expect(names(await listTagRows(ownView("a"), "", { id: "apple", name: "apple" }, 50))).toEqual([]);
	});
});
