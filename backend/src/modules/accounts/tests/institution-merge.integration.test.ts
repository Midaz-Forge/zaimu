import { afterAll, beforeAll, describe, expect, mock, test } from "bun:test";
import { Elysia } from "elysia";
import { Client } from "pg";
import { closeDatabase, queryRaw } from "sql";
import contract from "../../../../../packages/sql/out/prisma/contract.json";
import { installContractFixture } from "../../../../../packages/sql/tests/contract-fixture";
import { requireFixtureUrl } from "../../../../../scripts/testing/fixture";

const url = requireFixtureUrl("DATABASE_TEST_URL");
let currentUser = "admin";
const realAuth = await import("~/modules/auth");
mock.module("~/modules/auth", () => ({
	...realAuth,
	requireUserId: async () => currentUser,
}));

const { InstitutionsController } = await import("../infra/elysia/InstitutionsController");
const { listInstitutionCatalog } = await import("../application/consolidate-legacy-institution");
const { GlobalPlugin } = await import("~/shared/infra/elysia/global");
const app = new Elysia().use(GlobalPlugin).use(InstitutionsController);
const call = (method: string, path: string, body?: unknown) =>
	app.handle(
		new Request(`http://localhost/financial-institutions${path}`, {
			body: body === undefined ? undefined : JSON.stringify(body),
			headers: { "content-type": "application/json" },
			method,
		}),
	);

const defaultRules = JSON.stringify({ cashback: null, workingDueDate: false });

async function addInstitution(
	id: string,
	name: string,
	options: {
		accountTypes?: string[] | null;
		aliases?: string[];
		closing?: boolean | null;
		creditCardRules?: unknown;
		currency?: string | null;
		defaultProfileRules?: unknown;
		logoUrl?: string | null;
		remainder?: boolean | null;
		refundSame?: string | null;
	} = {},
) {
	await queryRaw(
		`INSERT INTO "FinancialInstitution" ("id","name","normalizedName","status","version","currency","accountTypes","aliases","logoUrl","operatingCountryCodes","creditStatementClosingInclusive","creditInstallmentRemainderOnFirst","creditRefundSameStatementPolicy","creditRefundLaterStatementPolicy","creditCardRules","updatedAt") VALUES ($1,$2,$3,'APPROVED',1,$4,$5::varchar[],$6::varchar[],$7,$8::varchar[],$9,$10,$11,$12,$13::json,NOW())`,
		[
			id,
			name,
			name.toLowerCase(),
			options.currency ?? null,
			options.accountTypes ?? null,
			options.aliases ?? [],
			options.logoUrl ?? null,
			[],
			options.closing ?? null,
			options.remainder ?? null,
			options.refundSame ?? null,
			null,
			options.creditCardRules === undefined ? null : JSON.stringify(options.creditCardRules),
		],
	);
	await queryRaw(
		`INSERT INTO "FinancialInstitutionProfile" ("id","institutionId","name","isDefault","creditCardRules","updatedAt") VALUES ($1,$2,'Padrão',true,$3::json,NOW())`,
		[
			`${id}-default`,
			id,
			options.defaultProfileRules === undefined ? null : JSON.stringify(options.defaultProfileRules),
		],
	);
}

async function addPolicy(
	id: string,
	institutionId: string,
	profileId: string | null,
	options: {
		accountType?: string | null;
		countryCode?: string | null;
		currency?: string | null;
		effectiveDate: string;
		effectiveUntil?: string | null;
		fixedRate?: number | null;
	},
) {
	await queryRaw(
		`INSERT INTO "FinancialInstitutionYieldPolicy" ("id","financialInstitutionId","profileId","countryCode","currency","accountType","effectiveDate","effectiveUntil","yieldPeriod","yieldTaxIds","yieldTaxMode","updatedAt") VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'{}'::varchar[],'DAILY',NOW())`,
		[
			id,
			institutionId,
			profileId,
			options.countryCode ?? "BR",
			options.currency ?? "BRL",
			options.accountType ?? null,
			options.effectiveDate,
			options.effectiveUntil ?? null,
			options.fixedRate == null ? null : "MONTHLY",
		],
	);
	if (options.fixedRate != null)
		await queryRaw(
			`INSERT INTO "FinancialInstitutionYieldRule" ("id","financialYieldPolicyId","position","yieldFixedRate") VALUES ($1,$2,0,$3)`,
			[`${id}-rule`, id, String(options.fixedRate)],
		);
}

beforeAll(async () => {
	const client = new Client({ connectionString: url });
	await client.connect();
	try {
		await installContractFixture(client, contract);
	} finally {
		await client.end();
	}
	await queryRaw(
		`INSERT INTO "user" ("id","email","name","role") VALUES ('admin','admin@test.invalid','Admin','ADMIN'),('owner','owner@test.invalid','Owner','USER'),('other','other@test.invalid','Other','USER')`,
	);
});
afterAll(() => closeDatabase());

describe("merging materialized institutions", () => {
	test("previews set and different rules, requires resolutions and only admins can merge", async () => {
		await addInstitution("route-source", "Cartão Duplicado", {
			accountTypes: ["CREDIT_CARD"],
			closing: true,
			creditCardRules: {
				cashback: {
					conversionAmount: null,
					conversionPoints: null,
					kind: "CASHBACK",
					rate: 1,
					yieldPeriod: null,
					yieldReferencePercentage: null,
					yieldReferenceRate: null,
				},
				workingDueDate: true,
			},
			currency: "BRL",
		});
		await addInstitution("route-target", "Cartão Destino", {
			closing: false,
			creditCardRules: {
				cashback: null,
				confirmed: ["workingDueDate"],
				workingDueDate: false,
			},
			currency: "BRL",
		});
		await queryRaw(
			`INSERT INTO "FinancialAccount" ("id","userId","type","institutionId","name") VALUES ('route-account','owner','CHECKING','route-source','Conta')`,
		);

		currentUser = "admin";
		const preview = await call("GET", "/review/catalog/route-source/merge-preview?targetId=route-target");
		expect(preview.status).toBe(200);
		const body = (await preview.json()) as {
			conflicts: { key: string; kind: string; source: unknown; target: unknown }[];
		};
		expect(body.conflicts.map(conflict => conflict.key)).toEqual([
			"creditCardRules.workingDueDate",
			"creditStatementClosingInclusive",
		]);
		expect(body.conflicts[0]).toMatchObject({
			kind: "RULE",
			source: true,
			target: false,
		});

		const unresolved = await call("POST", "/review/catalog/route-source/merge", {
			targetId: "route-target",
		});
		expect(unresolved.status).toBe(409);
		expect(
			(
				await queryRaw<{ status: string }>(
					`SELECT "status" FROM "FinancialInstitution" WHERE "id"='route-source'`,
				)
			)[0]?.status,
		).toBe("APPROVED");
		expect(
			await queryRaw(`SELECT "id" FROM "FinancialAccount" WHERE "institutionId"='route-target'`),
		).toHaveLength(0);

		currentUser = "owner";
		const forbidden = await call("POST", "/review/catalog/route-source/merge", {
			resolutions: {
				"creditCardRules.workingDueDate": "TARGET",
				creditStatementClosingInclusive: "SOURCE",
			},
			targetId: "route-target",
		});
		expect(forbidden.status).toBe(403);

		currentUser = "admin";
		const merged = await call("POST", "/review/catalog/route-source/merge", {
			asAlias: true,
			resolutions: {
				"creditCardRules.workingDueDate": "TARGET",
				creditStatementClosingInclusive: "SOURCE",
			},
			targetId: "route-target",
		});
		expect(merged.status).toBe(200);
		expect(await merged.json()).toEqual({
			accounts: 1,
			institutionId: "route-target",
			sourceId: "route-source",
			status: "APPROVED",
		});
		const [target] = await queryRaw<{
			accountTypes: string[];
			aliases: string[];
			creditCardRules: {
				cashback: { rate: number } | null;
				confirmed?: string[];
				workingDueDate: boolean;
			};
			creditInstallmentRemainderOnFirst: boolean | null;
			creditStatementClosingInclusive: boolean | null;
		}>(
			`SELECT "accountTypes","aliases","creditCardRules","creditInstallmentRemainderOnFirst","creditStatementClosingInclusive" FROM "FinancialInstitution" WHERE "id"='route-target'`,
		);
		expect(target.accountTypes).toEqual(["CREDIT_CARD"]);
		expect(target.creditStatementClosingInclusive).toBe(true);
		expect(target.creditCardRules).toMatchObject({
			cashback: { rate: 1 },
			confirmed: ["workingDueDate"],
			workingDueDate: false,
		});
		expect(target.aliases).toEqual(["Cartão Duplicado"]);
		expect(target.creditInstallmentRemainderOnFirst).toBeNull();
		const [source] = await queryRaw<{ status: string; version: number }>(
			`SELECT "status","version" FROM "FinancialInstitution" WHERE "id"='route-source'`,
		);
		expect(source).toEqual({ status: "MERGED", version: 2 });
		const [account] = await queryRaw<{ institutionId: string }>(
			`SELECT "institutionId" FROM "FinancialAccount" WHERE "id"='route-account'`,
		);
		expect(account?.institutionId).toBe("route-target");
		expect(
			(
				await queryRaw<{ kind: string; status: string }>(
					`SELECT "kind","status" FROM "FinancialInstitutionProposal" WHERE "institutionId"='route-source' AND "kind"='MERGE'`,
				)
			).at(0),
		).toEqual({ kind: "MERGE", status: "APPROVED" });
		expect(
			await queryRaw(
				`SELECT "id" FROM "InstitutionReviewAudit" WHERE "action"='APPROVE' AND "payload"->>'targetId'='route-target'`,
			),
		).toHaveLength(1);
		expect((await listInstitutionCatalog("owner")).some(item => item.id === "route-source")).toBe(false);
	});

	test("moves accounts, profiles, histories, links, loans and policies and diffs conflicting policies", async () => {
		await addInstitution("full-source", "Cartão Origem", {
			accountTypes: ["CHECKING"],
			aliases: ["Origem"],
			closing: true,
			creditCardRules: {
				cashback: null,
				workingDueDate: true,
			},
			currency: "BRL",
			defaultProfileRules: { cardNetwork: "VISA" },
			logoUrl: "https://img.test/source.png",
			refundSame: "KEEP_INSTALLMENTS",
		});
		await addInstitution("full-target", "Cartão Final", {
			closing: false,
			creditCardRules: {
				cashback: null,
				confirmed: ["workingDueDate"],
				workingDueDate: false,
			},
			currency: "BRL",
			defaultProfileRules: { cardNetwork: "MASTERCARD" },
			remainder: true,
		});
		await queryRaw(
			`INSERT INTO "FinancialInstitutionProfile" ("id","institutionId","name","isDefault","creditCardRules","updatedAt") VALUES ('full-source-premium','full-source','Premium',false,$1::json,NOW()),('full-target-premium','full-target','Premium',false,'{"transitionMode":"NEXT_CYCLE"}'::json,NOW())`,
			[JSON.stringify({ transitionMode: "EXTRA_CYCLE" })],
		);
		await queryRaw(
			`INSERT INTO "FinancialAccount" ("id","userId","type","institutionId","name") VALUES ('full-source-checking','owner','CHECKING','full-source','Conta'),('full-source-card','owner','CREDIT_CARD','full-source','Cartão'),('full-target-checking','owner','CHECKING','full-target','Conta')`,
		);
		await queryRaw(
			`INSERT INTO "Loan" ("id","userId","institutionId","lender","principalAmount","interestRate","totalInstallments","installmentAmount","dueDay","startDate","firstDueDate") VALUES ('full-loan','owner','full-source','Cartão Origem',100,0.01,1,101,5,'2026-01-01','2026-02-05')`,
		);
		await queryRaw(
			`INSERT INTO "YieldProfile" ("id","institutionId","name") VALUES ('full-yield-profile','full-source','Só da origem'),('full-yield-profile-free','full-source','Da origem'),('full-target-yield-profile','full-target','Só da origem')`,
		);
		await queryRaw(
			`INSERT INTO "FinancialInstitutionProviderLink" ("id","provider","externalId","institutionId","name","updatedAt") VALUES ('full-provider-link','POLP','ext-full','full-source','Cartão Origem',NOW())`,
		);
		await queryRaw(
			`INSERT INTO "UserFinancialInstitution" ("id","userId","institutionId","globalRulesFrom") VALUES ('full-source-link-owner','owner','full-source','2026-02-01'),('full-target-link-owner','owner','full-target','2026-01-15'),('full-source-link-other','other','full-source',NULL)`,
		);
		await queryRaw(
			`INSERT INTO "UserInstitutionProfileChange" ("id","linkId","profileId","effectiveDate") VALUES ('full-source-change-default','full-source-link-owner','full-source-default','2026-02-01'),('full-source-change-collision','full-source-link-owner','full-source-premium','2026-03-01'),('full-target-change-owner','full-target-link-owner','full-target-premium','2026-03-01'),('full-source-change-other','full-source-link-other','full-source-default','2026-04-01')`,
		);
		await queryRaw(
			`INSERT INTO "FinancialAccountProfileChange" ("id","financialAccountId","institutionProfileId","effectiveDate") VALUES ('full-account-change','full-source-card','full-source-default','2026-05-01')`,
		);
		await addPolicy("full-source-policy-move", "full-source", "full-source-default", {
			effectiveDate: "2025-01-01",
			effectiveUntil: "2025-12-01",
			fixedRate: 1,
		});
		await addPolicy("full-source-policy-conflict", "full-source", "full-source-default", {
			effectiveDate: "2026-02-01",
			effectiveUntil: "2026-03-01",
			fixedRate: 3,
		});
		await addPolicy("full-target-policy-conflict", "full-target", "full-target-default", {
			effectiveDate: "2026-01-01",
			fixedRate: 9,
		});
		await addPolicy("full-source-policy-keep", "full-source", "full-source-default", {
			countryCode: "US",
			currency: "USD",
			effectiveDate: "2026-01-01",
			fixedRate: 4,
		});
		await addPolicy("full-target-policy-us", "full-target", "full-target-default", {
			countryCode: "US",
			currency: "USD",
			effectiveDate: "2026-01-01",
			fixedRate: 5,
		});
		await queryRaw(
			`INSERT INTO "FinancialInstitutionProposal" ("id","institutionId","authorId","kind","baseVersion","payload","status","updatedAt") VALUES ('full-pending-proposal','full-source','owner','CARD_RULES',1,'{}'::json,'PENDING',NOW())`,
		);

		currentUser = "admin";
		const preview = await call("GET", "/review/catalog/full-source/merge-preview?targetId=full-target");
		expect(preview.status).toBe(200);
		const previewBody = (await preview.json()) as {
			conflicts: { key: string; kind: string; source: unknown; target: unknown }[];
		};
		expect(previewBody.conflicts.map(conflict => conflict.key)).toEqual([
			"creditCardRules.workingDueDate",
			"creditStatementClosingInclusive",
			"profile.default.cardNetwork",
			"policy:full-source-policy-keep",
			"policy:full-source-policy-conflict",
		]);
		const policyConflict = previewBody.conflicts.find(
			conflict => conflict.key === "policy:full-source-policy-conflict",
		)!;
		expect(policyConflict.kind).toBe("POLICY");
		expect(policyConflict.source).toMatchObject({
			effectiveDate: "2026-02-01",
			effectiveUntil: "2026-03-01",
			profileName: "Padrão",
			rules: [
				{
					upToBalance: null,
					yieldFixedRate: 3,
					yieldReferencePercentage: null,
					yieldReferenceType: null,
				},
			],
			yieldPeriod: "MONTHLY",
		});
		expect(policyConflict.target).toEqual([
			expect.objectContaining({
				effectiveDate: "2026-01-01",
				effectiveUntil: null,
				profileName: "Padrão",
				rules: [expect.objectContaining({ yieldFixedRate: 9 })],
			}),
		]);

		const merged = await call("POST", "/review/catalog/full-source/merge", {
			asAlias: true,
			resolutions: {
				"creditCardRules.workingDueDate": "TARGET",
				creditStatementClosingInclusive: "TARGET",
				"policy:full-source-policy-conflict": "SOURCE",
				"policy:full-source-policy-keep": "TARGET",
				"profile.default.cardNetwork": "SOURCE",
			},
			targetId: "full-target",
		});
		expect(merged.status).toBe(200);
		expect(await merged.json()).toMatchObject({
			accounts: 2,
			institutionId: "full-target",
			sourceId: "full-source",
		});
		// target keeps its own name and rules chosen, receives source-only ones, and moves metadata.
		const [target] = await queryRaw<{
			aliases: string[];
			creditCardRules: { workingDueDate: boolean };
			creditInstallmentRemainderOnFirst: boolean | null;
			creditRefundSameStatementPolicy: string | null;
			creditStatementClosingInclusive: boolean | null;
			logoUrl: string | null;
			status: string;
		}>(
			`SELECT "aliases","creditCardRules","creditInstallmentRemainderOnFirst","creditRefundSameStatementPolicy","creditStatementClosingInclusive","logoUrl","status" FROM "FinancialInstitution" WHERE "id"='full-target'`,
		);
		expect(target).toMatchObject({
			aliases: ["Cartão Origem", "Origem"],
			creditCardRules: { workingDueDate: false },
			creditInstallmentRemainderOnFirst: true,
			creditRefundSameStatementPolicy: "KEEP_INSTALLMENTS",
			creditStatementClosingInclusive: false,
			logoUrl: "https://img.test/source.png",
			status: "APPROVED",
		});
		const [targetDefault] = await queryRaw<{ creditCardRules: { cardNetwork: string } }>(
			`SELECT "creditCardRules" FROM "FinancialInstitutionProfile" WHERE "id"='full-target-default'`,
		);
		expect(targetDefault.creditCardRules).toEqual({ cardNetwork: "VISA" });
		const profiles = await queryRaw<{ id: string; institutionId: string; name: string }>(
			`SELECT "id","institutionId","name" FROM "FinancialInstitutionProfile" WHERE "institutionId"='full-target' ORDER BY "name"`,
		);
		expect(profiles).toEqual(
			expect.arrayContaining([
				{ id: "full-target-premium", institutionId: "full-target", name: "Premium" },
				{ id: "full-source-premium", institutionId: "full-target", name: "Premium (mesclada)" },
			]),
		);
		// duplicate account names are kept apart; every account belongs to the target now.
		const accounts = await queryRaw<{ id: string; institutionId: string; name: string }>(
			`SELECT "id","institutionId","name" FROM "FinancialAccount" WHERE "id" LIKE 'full-%' ORDER BY "id"`,
		);
		expect(accounts).toEqual([
			{ id: "full-source-card", institutionId: "full-target", name: "Cartão" },
			{ id: "full-source-checking", institutionId: "full-target", name: "Conta (Cartão Origem)" },
			{ id: "full-target-checking", institutionId: "full-target", name: "Conta" },
		]);
		const [loan] = await queryRaw<{ institutionId: string }>(
			`SELECT "institutionId" FROM "Loan" WHERE "id"='full-loan'`,
		);
		expect(loan?.institutionId).toBe("full-target");
		const yieldProfiles = await queryRaw<{ id: string; institutionId: string; name: string }>(
			`SELECT "id","institutionId","name" FROM "YieldProfile" WHERE "id" IN ('full-yield-profile','full-yield-profile-free','full-target-yield-profile') ORDER BY "id"`,
		);
		expect(yieldProfiles).toEqual([
			{ id: "full-target-yield-profile", institutionId: "full-target", name: "Só da origem" },
			{ id: "full-yield-profile", institutionId: "full-target", name: "Só da origem (mesclada)" },
			{ id: "full-yield-profile-free", institutionId: "full-target", name: "Da origem" },
		]);
		const [link] = await queryRaw<{ institutionId: string }>(
			`SELECT "institutionId" FROM "FinancialInstitutionProviderLink" WHERE "id"='full-provider-link'`,
		);
		expect(link?.institutionId).toBe("full-target");
		const [accountChange] = await queryRaw<{ institutionProfileId: string }>(
			`SELECT "institutionProfileId" FROM "FinancialAccountProfileChange" WHERE "id"='full-account-change'`,
		);
		expect(accountChange?.institutionProfileId).toBe("full-target-default");
		// The owner keeps one link; the target's change at the same date wins and the other is moved.
		const ownerLinks = await queryRaw<{
			globalRulesFrom: Date | null;
			id: string;
			institutionId: string;
		}>(
			`SELECT "id","institutionId","globalRulesFrom" FROM "UserFinancialInstitution" WHERE "userId"='owner' AND "institutionId" IN ('full-source','full-target')`,
		);
		expect(ownerLinks).toEqual([
			{
				globalRulesFrom: new Date("2026-01-15T00:00:00.000Z"),
				id: "full-target-link-owner",
				institutionId: "full-target",
			},
		]);
		const ownerChanges = await queryRaw<{ effectiveDate: Date; profileId: string }>(
			`SELECT "effectiveDate","profileId" FROM "UserInstitutionProfileChange" WHERE "linkId"='full-target-link-owner' ORDER BY "effectiveDate"`,
		);
		expect(
			ownerChanges.map(change => [change.effectiveDate.toISOString().slice(0, 10), change.profileId]),
		).toEqual([
			["2026-02-01", "full-target-default"],
			["2026-03-01", "full-target-premium"],
		]);
		const otherLink = await queryRaw<{ id: string; institutionId: string }>(
			`SELECT "id","institutionId" FROM "UserFinancialInstitution" WHERE "userId"='other' AND "institutionId" IN ('full-source','full-target')`,
		);
		expect(otherLink).toEqual([{ id: "full-source-link-other", institutionId: "full-target" }]);
		const otherChanges = await queryRaw<{ profileId: string }>(
			`SELECT "profileId" FROM "UserInstitutionProfileChange" WHERE "linkId"='full-source-link-other'`,
		);
		expect(otherChanges).toEqual([{ profileId: "full-target-default" }]);
		// policies: source's non-overlapping period moved, conflicting period replaces the target range,
		// target-resolution period stays on the archived source.
		const targetPolicies = await queryRaw<{
			effectiveDate: Date;
			effectiveUntil: Date | null;
			id: string;
			profileId: string;
		}>(
			`SELECT "id","profileId","effectiveDate","effectiveUntil" FROM "FinancialInstitutionYieldPolicy" WHERE "financialInstitutionId"='full-target' AND "countryCode"='BR' AND "currency"='BRL' ORDER BY "effectiveDate"`,
		);
		expect(
			targetPolicies.map(policy => [
				policy.id,
				policy.profileId,
				policy.effectiveDate.toISOString().slice(0, 10),
				policy.effectiveUntil?.toISOString().slice(0, 10) ?? null,
			]),
		).toEqual([
			["full-source-policy-move", "full-target-default", "2025-01-01", "2025-12-01"],
			[expect.any(String), "full-target-default", "2026-01-01", "2026-02-01"],
			["full-source-policy-conflict", "full-target-default", "2026-02-01", "2026-03-01"],
			[expect.any(String), "full-target-default", "2026-03-01", null],
		]);
		const targetUs = await queryRaw<{ id: string }>(
			`SELECT "id" FROM "FinancialInstitutionYieldPolicy" WHERE "financialInstitutionId"='full-target' AND "countryCode"='US'`,
		);
		expect(targetUs).toEqual([{ id: "full-target-policy-us" }]);
		const sourceKept = await queryRaw<{ id: string }>(
			`SELECT "id" FROM "FinancialInstitutionYieldPolicy" WHERE "financialInstitutionId"='full-source' ORDER BY "id"`,
		);
		expect(sourceKept).toEqual([{ id: "full-source-policy-keep" }]);
		expect(
			(
				await queryRaw<{ status: string }>(
					`SELECT "status" FROM "FinancialInstitutionProposal" WHERE "id"='full-pending-proposal'`,
				)
			)[0]?.status,
		).toBe("SUPERSEDED");
	});
});
