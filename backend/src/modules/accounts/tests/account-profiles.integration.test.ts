import { afterAll, beforeAll, beforeEach, describe, expect, mock, test } from "bun:test";
import { getYieldSettings } from "@zaimu/finance/projected-yield";
import { Elysia } from "elysia";
import { Client } from "pg";
import { closeDatabase, queryRaw, withRawTransaction } from "sql";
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
const asAdmin = async (run: () => Promise<Response>) => {
	currentUser = "admin";
	try {
		return await run();
	} finally {
		currentUser = "owner";
	}
};
/** Ownership changes go through the same guard bypass as accepted account transfers. */
const transferAccount = (accountId: string, userId: string) =>
	withRawTransaction(async query => {
		await query("SELECT set_config('zaimu.account_transfer','on',true)");
		await query(`UPDATE "FinancialAccount" SET "userId"=$1 WHERE "id"=$2`, [userId, accountId]);
	});
const createProfile = async (body: object = turbo) => {
	const response = await asAdmin(() => call("POST", "/yield-profiles", body));
	if (response.status !== 200) throw new Error(`Falha ao criar perfil: ${response.status}`);
	return (await response.json()) as { id: string };
};
const propose = (body: object) => call("POST", "/yield-profile-proposals", body);
const review = (id: string, body: object) =>
	asAdmin(() => call("POST", `/yield-profile-proposals/review/${id}`, body));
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
		for (const id of ["owner", "stranger", "admin"])
			await client.query(
				`INSERT INTO "user" ("id","name","email","emailVerified","role","createdAt","updatedAt") VALUES ($1,$1,$2,true,$3,now(),now())`,
				[id, `${id}@example.test`, id === "admin" ? "ADMIN" : "USER"],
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
	await queryRaw(`DELETE FROM "YieldProfileProposal"`);
	await queryRaw(`DELETE FROM "YieldProfile"`);
	await queryRaw(`DELETE FROM "AppNotification"`);
	await transferAccount("pig", "owner");
	await queryRaw(`UPDATE "FinancialAccount" SET "institutionId"='bank',"historicalYieldSettings"=NULL`);
	replays.length = 0;
});
afterAll(() => closeDatabase());

describe("account profiles", () => {
	test("offers the institution's and the catalog's applicable profiles to every user", async () => {
		await createProfile();
		await createProfile({ ...turbo, institutionId: "bank", name: "Só do banco" });
		await createProfile({ ...turbo, institutionId: "other", name: "De outro banco" });
		const { profiles } = (await (await call("GET", "/pig/profiles")).json()) as {
			profiles: { kind: string; name: string }[];
		};
		expect(profiles.map(profile => `${profile.kind}:${profile.name}`)).toEqual([
			"DEFAULT:Padrão",
			"INSTITUTION:Epic",
			"YIELD:Cofrinho Turbinado",
			"YIELD:Só do banco",
		]);
		currentUser = "stranger";
		const listed = (await (await call("GET", "/yield-profiles")).json()) as { name: string }[];
		expect(listed.map(profile => profile.name)).toEqual([
			"Cofrinho Turbinado",
			"De outro banco",
			"Só do banco",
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

	test("a period without a start date applies from the beginning and clears frozen history", async () => {
		const { id } = await createProfile();
		await queryRaw(
			`UPDATE "FinancialAccount" SET "historicalYieldSettings"='{"throughDate":"2026-08-10","settings":{}}' WHERE "id"='pig'`,
		);
		const saved = await call("PUT", "/pig/profile-periods", {
			periods: [{ endDate: "2026-05-31", profileId: id }],
		});
		expect(saved.status).toBe(200);
		expect(await percentageOn("2026-04-30")).toBe(121);
		expect(await percentageOn("2026-05-31")).toBe(121);
		expect(await percentageOn("2026-06-01")).toBe(100);
		const { history } = (await (await call("GET", "/pig/profiles")).json()) as {
			history: { effectiveDate: string | null; profileId: string }[];
		};
		expect(history).toEqual([
			{ effectiveDate: null, profileId: id },
			{ effectiveDate: "2026-06-01", profileId: "default" },
		]);
		const [account] = await queryRaw<{ settings: string | null }>(
			`SELECT "historicalYieldSettings"::text AS "settings" FROM "FinancialAccount" WHERE "id"='pig'`,
		);
		expect(account).toEqual({ settings: null });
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

	test("rejects profiles of another institution, cards, strangers and non-admin writes", async () => {
		const { id } = await createProfile();
		const put = (account: string, profileId: string) =>
			call("PUT", `/${account}/profile-periods`, { periods: [{ profileId, startDate: "2026-05-01" }] });
		expect((await put("pig", "other-plus")).status).toBe(404);
		expect((await put("card", id)).status).toBe(400);
		expect((await call("POST", "/yield-profiles", turbo)).status).toBe(403);
		expect((await call("PUT", `/yield-profiles/${id}`, turbo)).status).toBe(403);
		expect((await call("DELETE", `/yield-profiles/${id}`)).status).toBe(403);
		expect((await call("GET", "/yield-profile-proposals/review")).status).toBe(403);
		expect(
			(await call("POST", "/yield-profile-proposals/review/missing", { action: "APPROVE" })).status,
		).toBe(403);
		currentUser = "stranger";
		expect((await put("pig", id)).status).toBe(404);
		expect((await asAdmin(() => call("PUT", "/yield-profiles/missing", turbo))).status).toBe(404);
		expect((await asAdmin(() => call("DELETE", "/yield-profiles/missing"))).status).toBe(404);
		expect(
			(await asAdmin(() => call("POST", "/yield-profiles", { ...turbo, institutionId: "missing" })))
				.status,
		).toBe(404);
		expect(
			(
				await asAdmin(() =>
					call("PUT", `/yield-profiles/${id}`, { ...turbo, institutionId: "missing" }),
				)
			).status,
		).toBe(400);
		expect(
			(
				await asAdmin(() =>
					call("POST", "/yield-profile-proposals/review/missing", { action: "APPROVE" }),
				)
			).status,
		).toBe(404);
	});

	test("rejects a profile without rates and a repeated name in the same scope", async () => {
		expect((await asAdmin(() => call("POST", "/yield-profiles", { name: "Vazio" }))).status).toBe(400);
		await createProfile();
		const repeated = await asAdmin(() =>
			call("POST", "/yield-profiles", { ...turbo, name: "cofrinho turbinado" }),
		);
		expect(repeated.status).toBe(409);
		const otherScope = await createProfile({ ...turbo, institutionId: "bank" });
		expect(otherScope.id).toBeTruthy();
	});

	test("editing and deleting a profile replay the accounts that use it", async () => {
		const { id } = await createProfile();
		await call("PUT", "/pig/profile-periods", { periods: [{ profileId: id, startDate: "2026-05-01" }] });
		replays.length = 0;
		const edited = await asAdmin(() =>
			call("PUT", `/yield-profiles/${id}`, { ...turbo, yieldReferencePercentage: 130 }),
		);
		expect(edited.status).toBe(200);
		expect(await percentageOn("2026-05-10")).toBe(130);
		const restricted = await asAdmin(() =>
			call("PUT", `/yield-profiles/${id}`, { ...turbo, institutionId: "other" }),
		);
		expect(restricted.status).toBe(409);
		expect((await asAdmin(() => call("DELETE", `/yield-profiles/${id}`))).status).toBe(200);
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

	test("a catalog profile stays in force when the account changes owner", async () => {
		const { id } = await createProfile();
		await call("PUT", "/pig/profile-periods", { periods: [{ profileId: id, startDate: "2026-05-01" }] });
		await transferAccount("pig", "stranger");
		expect(await percentageOn("2026-05-10")).toBe(121);
		currentUser = "stranger";
		const { history } = (await (await call("GET", "/pig/profiles")).json()) as {
			history: { profileId: string }[];
		};
		expect(history.map(change => change.profileId)).toEqual([id]);
	});

	test("a suggestion only becomes a profile after an admin approves it", async () => {
		const created = await propose({ ...turbo, kind: "CREATE" });
		expect(created.status).toBe(200);
		const { id: proposalId } = (await created.json()) as { id: string };
		const listed = (await (await call("GET", "/yield-profiles")).json()) as { name: string }[];
		expect(listed).toEqual([]);
		const own = (await (await call("GET", "/yield-profile-proposals")).json()) as {
			id: string;
			status: string;
			payload: { name: string };
		}[];
		expect(own).toMatchObject([
			{ id: proposalId, payload: { name: "Cofrinho Turbinado" }, status: "PENDING" },
		]);
		const [notice] = await queryRaw(
			`SELECT "type" FROM "AppNotification" WHERE "userId"='admin' AND "payload"->>'proposalId'=$1`,
			[proposalId],
		);
		expect(notice).toEqual({ type: "YIELD_PROFILE_REVIEW" });
		const pending = (await (
			await asAdmin(() => call("GET", "/yield-profile-proposals/review"))
		).json()) as { id: string; authorName: string; current: unknown }[];
		expect(pending).toMatchObject([{ authorName: "owner", current: null, id: proposalId }]);
		const approved = await review(proposalId, { action: "APPROVE" });
		expect(approved.status).toBe(200);
		expect(await approved.json()).toEqual({ id: proposalId, status: "APPROVED" });
		const [profile] = await queryRaw<{ name: string }>(`SELECT "name" FROM "YieldProfile"`);
		expect(profile).toEqual({ name: "Cofrinho Turbinado" });
		const [result] = await queryRaw(
			`SELECT "type" FROM "AppNotification" WHERE "userId"='owner' AND "type"='YIELD_PROFILE_REVIEW_RESULT'`,
		);
		expect(result).toBeTruthy();
	});

	test("rejecting a suggestion requires a reason and leaves the catalog unchanged", async () => {
		const { id } = (await (await propose({ ...turbo, kind: "CREATE" })).json()) as { id: string };
		expect((await review(id, { action: "REJECT" })).status).toBe(400);
		expect((await review(id, { action: "REJECT", reason: "Taxa incorreta" })).status).toBe(200);
		expect((await review(id, { action: "APPROVE" })).status).toBe(409);
		expect(await queryRaw(`SELECT "id" FROM "YieldProfile"`)).toEqual([]);
		const [own] = (await (await call("GET", "/yield-profile-proposals")).json()) as {
			status: string;
			reason: string;
		}[];
		expect(own).toMatchObject({ reason: "Taxa incorreta", status: "REJECTED" });
	});

	test("a suggested edit waits for review and confirms the version when the profile changed", async () => {
		const { id } = await createProfile();
		await call("PUT", "/pig/profile-periods", { periods: [{ profileId: id, startDate: "2026-05-01" }] });
		replays.length = 0;
		const suggestion = await propose({
			...turbo,
			kind: "UPDATE",
			yieldProfileId: id,
			yieldReferencePercentage: 130,
		});
		expect(suggestion.status).toBe(200);
		const { id: proposalId } = (await suggestion.json()) as { id: string };
		const changed = await asAdmin(() =>
			call("PUT", `/yield-profiles/${id}`, { ...turbo, yieldReferencePercentage: 125 }),
		);
		expect(changed.status).toBe(200);
		expect((await review(proposalId, { action: "APPROVE" })).status).toBe(409);
		const pending = (await (
			await asAdmin(() => call("GET", "/yield-profile-proposals/review"))
		).json()) as { id: string; baseVersion: number; current: { version: number } }[];
		const current = pending.find(proposal => proposal.id === proposalId)!;
		expect(current.baseVersion).toBe(1);
		expect(current.current.version).toBe(2);
		replays.length = 0;
		expect((await review(proposalId, { action: "APPROVE", confirmedVersion: 2 })).status).toBe(200);
		expect(await percentageOn("2026-05-10")).toBe(130);
		expect(replays).toEqual([{ accountId: "pig", from: "2026-05-01" }]);
	});

	test("rejects incoherent, invalid or repeated suggestions and limits pending ones", async () => {
		const { id } = await createProfile();
		expect((await propose({ ...turbo, kind: "CREATE", yieldProfileId: id })).status).toBe(400);
		expect((await propose({ ...turbo, kind: "UPDATE" })).status).toBe(400);
		expect((await propose({ ...turbo, kind: "UPDATE", yieldProfileId: "missing" })).status).toBe(404);
		expect((await propose({ kind: "CREATE", name: "Vazio" })).status).toBe(400);
		expect((await propose({ ...turbo, kind: "CREATE" })).status).toBe(409);
		for (let index = 0; index < 20; index++)
			expect(
				(await propose({ ...turbo, kind: "UPDATE", name: `Sugestão ${index}`, yieldProfileId: id }))
					.status,
			).toBe(200);
		expect((await propose({ ...turbo, kind: "UPDATE", yieldProfileId: id })).status).toBe(429);
		await queryRaw(`UPDATE "YieldProfileProposal" SET "status"='REJECTED' WHERE "authorId"='owner'`);
		await queryRaw(
			`INSERT INTO "FinancialInstitution" ("id","name","normalizedName","status","userId") VALUES ('private-bank','Privado','privado','LEGACY_PRIVATE','admin')`,
		);
		const hidden = await createProfile({
			...turbo,
			institutionId: "private-bank",
			name: "Só do privado",
		});
		expect((await propose({ ...turbo, kind: "UPDATE", yieldProfileId: hidden.id })).status).toBe(404);
		const scoped = await createProfile({ ...turbo, institutionId: "bank", name: "Do banco" });
		expect(
			(await propose({ ...turbo, kind: "UPDATE", name: "Do banco", yieldProfileId: scoped.id })).status,
		).toBe(200);
	});
});
