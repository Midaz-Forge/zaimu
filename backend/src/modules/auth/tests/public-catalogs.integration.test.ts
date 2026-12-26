import { afterAll, beforeAll, expect, test } from "bun:test";
import Elysia from "elysia";
import { Client } from "pg";
import { installContractFixture } from "../../../../../packages/sql/tests/contract-fixture";
import { requireFixtureUrl } from "../../../../../scripts/testing/fixture";

let request: (path: string, init?: RequestInit) => Promise<Response>;
let closeDatabase: typeof import("~/shared/infra/sql").closeDatabase;

beforeAll(async () => {
	const database = new Client({ connectionString: requireFixtureUrl("DATABASE_URL") });
	await database.connect();
	await installContractFixture(
		database,
		await Bun.file(
			new URL("../../../../../packages/sql/out/prisma/contract.json", import.meta.url),
		).json(),
	);
	await database.query(`INSERT INTO "YieldCalendarCountry" ("code") VALUES ('BR') ON CONFLICT DO NOTHING`);
	await database.end();
	process.env.REDIS_URL = requireFixtureUrl("CACHE_TEST_REDIS_URL");
	const [{ AuthPlugin }, { TaxesController }, { YieldCalendarController }] = await Promise.all([
		import("../AuthPlugin"),
		import("~/modules/taxes/TaxesController"),
		import("~/modules/yield-calendar/YieldCalendarController"),
	]);
	({ closeDatabase } = await import("~/shared/infra/sql"));
	const app = new Elysia().use(AuthPlugin).use(TaxesController).use(YieldCalendarController);
	request = async (path, init) => app.handle(new Request(`http://127.0.0.1:3333${path}`, init));
});
afterAll(async () => closeDatabase?.());

test("global catalogs are readable without a session, even with a stale credential", async () => {
	for (const headers of [new Headers(), new Headers({ authorization: "Bearer expired" })]) {
		const calendar = await request("/yield-calendar", { headers });
		expect(calendar.status).toBe(200);
		const { countries } = (await calendar.json()) as { countries: unknown[] };
		expect(countries).toContainEqual(expect.objectContaining({ code: "BR" }));
		expect((await request("/tax-definitions", { headers })).status).toBe(200);
	}
});

test("everything around the public catalogs still requires a session", async () => {
	expect((await request("/yield-calendar", { method: "POST" })).status).not.toBe(200);
	expect((await request("/admin/yield-calendar/access")).status).toBe(401);
	expect((await request("/admin/access")).status).toBe(401);
});
