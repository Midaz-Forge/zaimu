import { afterAll, beforeAll, beforeEach, describe, expect, mock, test } from "bun:test";
import { getYieldSettings } from "@zaimu/finance/projected-yield";
import { Elysia } from "elysia";
import { Client } from "pg";
import { closeDatabase, queryRaw } from "sql";
import contract from "../../../../../packages/sql/out/prisma/contract.json";
import { installContractFixture } from "../../../../../packages/sql/tests/contract-fixture";
import { requireFixtureUrl } from "../../../../../scripts/testing/fixture";

const url = requireFixtureUrl("DATABASE_TEST_URL");
const sql = (path: string) => Bun.file(new URL(path, import.meta.url)).text();
let currentUser = "owner";
const replays: { accountId: string; from: string }[] = [];
const realAuth = await import("~/modules/auth");
const realSession = await import("~/modules/auth/session");
const realRateJobs = await import("~/modules/reference-rates/application/reference-rate-jobs");
mock.module("~/modules/auth", () => ({ ...realAuth, requireUserId: async () => currentUser }));
mock.module("~/modules/auth/session", () => ({ ...realSession, requireUserId: async () => currentUser }));
mock.module("~/modules/reference-rates/application/reference-rate-jobs", () => ({
	...realRateJobs,
	enqueueAccountYieldRecalculation: async (accountId: string, from: Date) => {
		replays.push({ accountId, from: from.toLocaleDateString("sv-SE") });
	},
}));

const { AccountProfilesController } = await import("../infra/elysia/AccountProfilesController");
const { AccountsController } = await import("../infra/elysia/AccountsController");
const { getInstitutionProfileContext } = await import("../application/get-institution-profile-context");
const { copyYieldProfilesToRecipient } = await import("../application/account-profiles");
const { GlobalPlugin } = await import("~/shared/infra/elysia/global");
const app = new Elysia().use(GlobalPlugin).use(AccountProfilesController).use(AccountsController);
const call = (method: string, path: string, body?: unknown) =>
	app.handle(
		new Request(`http://localhost/financial-accounts${path}`, {
			body: body === undefined ? undefined : JSON.stringify(body),
			headers: { "content-type": "application/json" },
			method,
		}),
	);
const turbo = { name: "Cofrinho Turbinado", yieldReferencePercentage: 121, yieldReferenceType: "CDI" };
const createProfile = async (body: object = turbo) =>
	(await (await call("POST", "/yield-profiles", body)).json()) as { id: string };
const percentageOn = async (day: string, accountId = "pig") => {
	const context = (await getInstitutionProfileContext([accountId])).get(accountId)!;
	const settings = getYieldSettings(
		{
			...context,
			createdAt: "2026-01-01",
			id: accountId,
			type: "SAVINGS",
			yieldReferencePercentage: 100,
			yieldReferenceType: "CDI",
		},
		day,
	);
	return (settings as { yieldReferencePercentage?: number }).yieldReferencePercentage;
};

beforeAll(async () => {
	const client = new Client({ connectionString: url });
	await client.connect();
	try {
		await installContractFixture(client, contract);
		await client.query(await sql("../../../../../packages/sql/scripts/account-transfer-guards.sql"));
		await client.query(await sql("../../../../../packages/sql/scripts/data-sharing.sql"));
		for (const id of ["owner", "stranger"])
			await client.query(
				`INSERT INTO "user" ("id","name","email","emailVerified","createdAt","updatedAt") VALUES ($1,$1,$2,true,now(),now())`,
				[id, `${id}@example.test`],
			);
		await client.query(
			`INSERT INTO "FinancialInstitution" ("id","name","normalizedName","status") VALUES ('bank','Banco','banco','APPROVED'),('other','Outro','outro','APPROVED')`,
		);
		await client.query(
			`INSERT INTO "FinancialInstitutionProfile" ("id","institutionId","name","isDefault") VALUES ('bank-default','bank','Padrão',true),('bank-epic','bank','Epic',false),('other-plus','other','Plus',false)`,
		);
		await client.query(
			`INSERT INTO "FinancialAccount" ("id","userId","institutionId","name","type","yieldCurrency") VALUES ('pig','owner','bank','Cofrinho','SAVINGS','BRL'),('card','owner','bank','Cartão','CREDIT_CARD','BRL')`,
		);
	} finally {
		await client.end();
	}
});
beforeEach(async () => {
	currentUser = "owner";
	await queryRaw(`DELETE FROM "FinancialAccountProfileChange"`);
	await queryRaw(`DELETE FROM "YieldProfile"`);
	await queryRaw(`UPDATE "FinancialAccount" SET "institutionId"='bank',"historicalYieldSettings"=NULL`);
	replays.length = 0;
});
afterAll(() => closeDatabase());

describe("account profiles", () => {
	test("offers the institution's and the owner's applicable profiles", async () => {
		await createProfile();
		await createProfile({ ...turbo, institutionId: "bank", name: "Só do banco" });
		await createProfile({ ...turbo, institutionId: "other", name: "De outro banco" });
		const { profiles } = (await (await call("GET", "/pig/profiles")).json()) as {
			profiles: { kind: string; name: string }[];
		};
		expect(profiles.map(profile => `${profile.kind}:${profile.name}`)).toEqual([
			"DEFAULT:Padrão",
			"INSTITUTION:Epic",
			"PERSONAL:Cofrinho Turbinado",
			"PERSONAL:Só do banco",
		]);
	});

	test("a period applies the profile and its end returns to the account's rule", async () => {
		const { id } = await createProfile();
		const saved = await call("PUT", "/pig/profile-periods", {
			periods: [{ endDate: "2026-05-31", profileId: id, startDate: "2026-05-01" }],
		});
		expect(saved.status).toBe(200);
		expect(await percentageOn("2026-04-30")).toBe(100);
		expect(await percentageOn("2026-05-01")).toBe(121);
		expect(await percentageOn("2026-05-31")).toBe(121);
		expect(await percentageOn("2026-06-01")).toBe(100);
		expect(replays).toEqual([{ accountId: "pig", from: "2026-05-01" }]);
	});

	test("saving replays only from the first changed day and shortens a frozen history", async () => {
		const { id } = await createProfile();
		const first = { endDate: "2026-05-31", profileId: id, startDate: "2026-05-01" };
		await call("PUT", "/pig/profile-periods", { periods: [first] });
		await queryRaw(
			`UPDATE "FinancialAccount" SET "historicalYieldSettings"='{"throughDate":"2026-08-10","settings":{}}' WHERE "id"='pig'`,
		);
		replays.length = 0;
		await call("PUT", "/pig/profile-periods", { periods: [first] });
		expect(replays).toEqual([]);
		await call("PUT", "/pig/profile-periods", {
			periods: [first, { profileId: "bank-epic", startDate: "2026-08-01" }],
		});
		expect(replays).toEqual([{ accountId: "pig", from: "2026-08-01" }]);
		const [account] = await queryRaw<{ through: string }>(
			`SELECT "historicalYieldSettings"->>'throughDate' AS "through" FROM "FinancialAccount" WHERE "id"='pig'`,
		);
		expect(account!.through).toBe("2026-07-31");
	});

	test("rejects profiles of another institution or person, cards and strangers", async () => {
		const { id } = await createProfile();
		const put = (account: string, profileId: string) =>
			call("PUT", `/${account}/profile-periods`, { periods: [{ profileId, startDate: "2026-05-01" }] });
		expect((await put("pig", "other-plus")).status).toBe(404);
		expect((await put("card", id)).status).toBe(400);
		currentUser = "stranger";
		expect((await put("pig", id)).status).toBe(404);
		expect((await call("PUT", `/yield-profiles/${id}`, turbo)).status).toBe(404);
		expect((await call("DELETE", `/yield-profiles/${id}`)).status).toBe(404);
	});

	test("rejects a profile without rates and a repeated name", async () => {
		expect((await call("POST", "/yield-profiles", { name: "Vazio" })).status).toBe(400);
		await createProfile();
		expect((await call("POST", "/yield-profiles", { ...turbo, name: "cofrinho turbinado" })).status).toBe(
			409,
		);
	});

	test("editing and deleting a profile replay the accounts that use it", async () => {
		const { id } = await createProfile();
		await call("PUT", "/pig/profile-periods", { periods: [{ profileId: id, startDate: "2026-05-01" }] });
		replays.length = 0;
		const edited = await call("PUT", `/yield-profiles/${id}`, {
			...turbo,
			yieldReferencePercentage: 130,
		});
		expect(edited.status).toBe(200);
		expect(await percentageOn("2026-05-10")).toBe(130);
		expect((await call("DELETE", `/yield-profiles/${id}`)).status).toBe(200);
		expect(await percentageOn("2026-05-10")).toBe(100);
		expect(replays).toEqual([
			{ accountId: "pig", from: "2026-05-01" },
			{ accountId: "pig", from: "2026-05-01" },
		]);
	});

	test("changing the account's institution drops only the profiles tied to the previous one", async () => {
		const { id } = await createProfile();
		await call("PUT", "/pig/profile-periods", {
			periods: [
				{ endDate: "2026-05-31", profileId: id, startDate: "2026-05-01" },
				{ profileId: "bank-epic", startDate: "2026-06-01" },
			],
		});
		expect((await call("PATCH", "/pig", { institutionId: "other" })).status).toBe(200);
		const { history } = (await (await call("GET", "/pig/profiles")).json()) as {
			history: { profileId: string }[];
		};
		expect(history.map(change => change.profileId)).toEqual([id, "default"]);
	});

	test("a transferred account keeps its timeline on the recipient's own copy", async () => {
		const { id } = await createProfile();
		await call("PUT", "/pig/profile-periods", { periods: [{ profileId: id, startDate: "2026-05-01" }] });
		await copyYieldProfilesToRecipient("stranger", ["pig"], new Map());
		await call("DELETE", `/yield-profiles/${id}`);
		expect(await percentageOn("2026-05-10")).toBe(121);
		currentUser = "stranger";
		const profiles = (await (await call("GET", "/yield-profiles")).json()) as { name: string }[];
		expect(profiles.map(profile => profile.name)).toEqual(["Cofrinho Turbinado"]);
	});
});
