import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { Client } from "pg";
import { closeDatabase, queryRaw } from "sql";
import contract from "../../../../../packages/sql/out/prisma/contract.json";
import { installContractFixture } from "../../../../../packages/sql/tests/contract-fixture";
import { requireFixtureUrl } from "../../../../../scripts/testing/fixture";
import { resolveStore } from "../application/resolve-store";
import { editStore, proposeStoreEdit, reviewStoreProposal } from "../application/store-proposals";
import { withStoreTags } from "../application/store-tags";

const url = requireFixtureUrl("DATABASE_TEST_URL");
const publishSql = new URL(
	"../../../../../packages/sql/migrations/app/20261223T2154_global_stores/publish.sql",
	import.meta.url,
);

describe("global store catalog", () => {
	beforeAll(async () => {
		const client = new Client({ connectionString: url });
		await client.connect();
		try {
			await installContractFixture(client, contract);
		} finally {
			await client.end();
		}
		await queryRaw(
			`INSERT INTO "user" ("id","email","name","role") VALUES ('owner','owner@test.invalid','Owner','USER'),('other','other@test.invalid','Other','USER'),('admin','admin@test.invalid','Admin','ADMIN')`,
		);
	});
	afterAll(() => closeDatabase());

	const add = async (name: string, userId = "owner") => (await resolveStore(userId, name))!;

	test("adding needs no approval and the same name is one store for everybody", async () => {
		const created = await add(" Mercado  Azul ");
		expect(created.name).toBe("Mercado Azul");
		expect((await add("MERCADO AZUL", "other")).id).toBe(created.id);
		const [first, second] = await Promise.all([add("Corrida"), add("corrida", "other")]);
		expect(first.id).toBe(second.id);
	});

	test("a rename waits for review and the old name keeps leading to the store", async () => {
		const store = await add("Olx");
		const proposal = await proposeStoreEdit("owner", store.id, "UPDATE", { name: "OLX Brasil" });
		expect(proposal.status).toBe("PENDING");
		expect((await add("Olx")).name).toBe("Olx");
		await expect(reviewStoreProposal("admin", proposal.id, "REJECT")).rejects.toThrow("motivo");
		await reviewStoreProposal("admin", proposal.id, "APPROVE");
		expect(await add("olx")).toMatchObject({ id: store.id, name: "OLX Brasil" });
		await expect(reviewStoreProposal("admin", proposal.id, "APPROVE")).rejects.toThrow("já revisada");
		// Going back to the first name reuses it instead of conflicting with itself.
		await editStore("admin", store.id, "UPDATE", { name: "OLX" });
		expect(await add("OLX Brasil")).toMatchObject({ id: store.id, name: "OLX" });
		const notified = await queryRaw<{ type: string; userId: string }>(
			`SELECT "type","userId" FROM "AppNotification" ORDER BY "type"`,
		);
		expect(notified).toEqual([
			{ type: "STORE_REVIEW", userId: "admin" },
			{ type: "STORE_REVIEW_RESULT", userId: "owner" },
		]);
	});

	test("a merge moves CNPJs and older names, and taken names are refused", async () => {
		const source = await add("Azul Loja");
		const target = await add("Loja Azul");
		await queryRaw(
			`INSERT INTO "StoreTaxId" ("storeId","taxId","source") VALUES ($1,'11222333000181','USER'),($2,'11222333000181','AUTO'),($1,'11444777000161','AUTO')`,
			[source.id, target.id],
		);
		await expect(proposeStoreEdit("owner", source.id, "UPDATE", { name: "loja azul" })).rejects.toThrow(
			"Já existe",
		);
		await editStore("admin", source.id, "UPDATE", { name: "Azul Store" });
		await editStore("admin", source.id, "MERGE", { targetId: target.id });
		for (const name of ["Azul Loja", "Azul Store"]) expect((await add(name)).id).toBe(target.id);
		expect(
			await queryRaw(
				`SELECT "taxId","source" FROM "StoreTaxId" WHERE "storeId"=ANY($1) ORDER BY "taxId"`,
				[[source.id, target.id]],
			),
		).toEqual([
			{ source: "USER", taxId: "11222333000181" },
			{ source: "AUTO", taxId: "11444777000161" },
		]);
		await expect(editStore("admin", source.id, "UPDATE", { name: "Volta" })).rejects.toThrow(
			"não encontrada",
		);
	});

	test("entries follow their store on a rename and on a merge, and other stores stay", async () => {
		const store = await add("Padaria");
		const target = await add("Padaria Central");
		await queryRaw(
			`INSERT INTO "Transaction" ("id","userId","amount","date","type","storeName") VALUES
			 ('t-own','owner',10,'2026-01-01','EXPENSE','Padaria'),('t-case','other',10,'2026-01-01','EXPENSE',' PADARIA '),
			 ('t-else','owner',10,'2026-01-01','EXPENSE','Padaria do Zé'),('t-none','owner',10,'2026-01-01','EXPENSE',NULL)`,
		);
		const names = async () =>
			Object.fromEntries(
				(
					await queryRaw<{ id: string; storeName: string | null }>(
						`SELECT "id","storeName" FROM "Transaction" WHERE "id" LIKE 't-%'`,
					)
				).map(row => [row.id, row.storeName]),
			);
		const others = { "t-else": "Padaria do Zé", "t-none": null };
		const proposal = await proposeStoreEdit("owner", store.id, "UPDATE", { name: "Padoca" });
		expect(await names()).toMatchObject({ "t-own": "Padaria" });
		await reviewStoreProposal("admin", proposal.id, "APPROVE");
		expect(await names()).toEqual({ "t-case": "Padoca", "t-own": "Padoca", ...others });
		await editStore("admin", store.id, "MERGE", { targetId: target.id });
		expect(await names()).toEqual({
			"t-case": "Padaria Central",
			"t-own": "Padaria Central",
			...others,
		});
	});

	test("a proposal made on an outdated version asks for confirmation", async () => {
		const store = await add("Versionada");
		const proposal = await proposeStoreEdit("owner", store.id, "UPDATE", { name: "Versão nova" });
		await editStore("admin", store.id, "UPDATE", { name: "VERSIONADA" });
		await expect(reviewStoreProposal("admin", proposal.id, "APPROVE")).rejects.toThrow("Versão alterada");
		await reviewStoreProposal("admin", proposal.id, "APPROVE", undefined, 2);
		expect((await add("versionada")).name).toBe("Versão nova");
	});

	test("store tags wait for review, add to new entries and follow merges", async () => {
		const store = await add("iFud");
		const proposal = await proposeStoreEdit("owner", store.id, "TAGS", { tags: [" Alimentação "] });
		expect(await withStoreTags("ifud", [])).toEqual([]);
		await reviewStoreProposal("admin", proposal.id, "APPROVE");
		expect(await withStoreTags(" IFUD ", [])).toEqual(["Alimentação"]);
		expect(await withStoreTags("iFud", ["alimentação", "Lazer"])).toEqual(["alimentação", "Lazer"]);
		expect(await withStoreTags("iFud", ["Lazer"])).toEqual(["Lazer", "Alimentação"]);
		await expect(proposeStoreEdit("owner", store.id, "TAGS", { tags: ["Alimentação"] })).rejects.toThrow(
			"diferentes",
		);
		const target = await add("iFud Oficial");
		await editStore("admin", target.id, "TAGS", { tags: ["ALIMENTAÇÃO", "Delivery"] });
		await editStore("admin", store.id, "MERGE", { targetId: target.id });
		expect(await withStoreTags("iFud", [])).toEqual(["ALIMENTAÇÃO", "Delivery"]);
		await editStore("admin", target.id, "TAGS", { tags: [] });
		expect(await withStoreTags("iFud", [])).toEqual([]);
	});

	test("publishing keeps the oldest of the stores with one name and repoints the cards", async () => {
		await queryRaw(`DROP INDEX "Store_normalizedName_key"`);
		await queryRaw(
			`INSERT INTO "Store" ("id","userId","name","normalizedName","createdAt") VALUES ('new','owner','IFOOD','ifood','2026-02-01'),('old','other','iFood','ifood','2026-01-01')`,
		);
		await queryRaw(
			`WITH account AS (INSERT INTO "FinancialAccount" ("id","userId","type") VALUES ('card-account','owner','CREDIT_CARD') RETURNING "id")
			 INSERT INTO "CreditCard" ("id","financialAccountId","creditLimit","dueDay","statementDay","restrictedStoreId") SELECT 'card',"id",1000,10,1,'new' FROM account`,
		);
		await queryRaw(await Bun.file(publishSql).text());
		expect(await queryRaw(`SELECT "id" FROM "Store" WHERE "normalizedName"='ifood'`)).toEqual([
			{ id: "old" },
		]);
		expect(await queryRaw(`SELECT "restrictedStoreId" FROM "CreditCard" WHERE "id"='card'`)).toEqual([
			{ restrictedStoreId: "old" },
		]);
	});
});
