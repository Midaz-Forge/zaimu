import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { requireFixtureUrl } from "../../../../../scripts/testing/fixture";
import type { Binding } from "../application/candidates";
import { normalizeTransaction } from "../domain/normalize";

const target: Binding = {
	connectionId: "connection",
	creditCardId: "card",
	financialAccountId: null,
	id: "binding",
	paused: false,
	remoteAccountId: "remote-card",
	syncedThrough: null,
};
let sql: typeof import("~/shared/infra/sql");
let missing: typeof import("../application/missing-stores");
let processRecord: typeof import("../application/process-record").processRecord;
let amount = 10;

/** What the bank reports, each with its own value so none is taken for another. */
const purchase = (id: string, description: string, changes = {}) =>
	normalizeTransaction(
		{
			accountId: "remote-card",
			amount: ++amount,
			billId: "bill",
			date: "2026-01-15",
			description,
			id,
			provider: "POLP",
			purchaseDate: "2026-01-15",
			...changes,
		},
		true,
		[{ closingDate: "2026-02-01", dueDate: "2026-02-10", id: "bill" }],
	);
const sync = (remote: ReturnType<typeof purchase>) =>
	sql.withRawTransaction(() => processRecord("owner", target, remote));
const storeOf = async (id: string) =>
	(
		await sql.queryRaw<{ storeName: string | null }>(
			`SELECT p."storeName" FROM "BankSyncRecord" r JOIN "CreditPurchaseRecord" p ON p."id"=r."localId" WHERE r."identity"=$1`,
			[`polp:${id}`],
		)
	)[0]?.storeName;
/** Purchases read before marketplaces and rules existed. */
const forgetStore = (id: string) =>
	sql.executeRaw(
		`UPDATE "CreditPurchaseRecord" SET "storeName"=NULL WHERE "id"=(SELECT "localId" FROM "BankSyncRecord" WHERE "identity"=$1)`,
		[`polp:${id}`],
	);
const groupOf = async (key: string, userId = "owner") =>
	(await missing.listMissingStores(userId)).groups.find(group => group.key === key);

describe("card purchases without a store", () => {
	beforeAll(async () => {
		process.env.DATABASE_URL = requireFixtureUrl("BANK_SYNC_TEST_URL");
		process.env.REDIS_URL = requireFixtureUrl("CACHE_TEST_REDIS_URL");
		sql = await import("~/shared/infra/sql");
		missing = await import("../application/missing-stores");
		({ processRecord } = await import("../application/process-record"));
		await sql.executeRaw(
			`INSERT INTO "Asset" ("code","kind","name","decimals") VALUES ('BRL','FIAT','Brazilian real',2) ON CONFLICT DO NOTHING`,
		);
		await sql.executeRaw(`INSERT INTO "user" ("id","email","name","aiEnabled") VALUES ('owner','owner@example.test','Owner',true),('other','other@example.test','Other',true);
   INSERT INTO "FinancialAccount" ("id","userId","type") VALUES ('card-account','owner','CREDIT_CARD');
   INSERT INTO "CreditCard" ("id","financialAccountId","creditLimit","dueDay","statementDay") VALUES ('card','card-account',100000,10,1);
   INSERT INTO "BankSyncConfig" ("userId") VALUES ('owner'),('other');
   INSERT INTO "BankSyncConnection" ("id","userId","provider","externalId","bankName","status","remoteAccounts") VALUES ('connection','owner','POLP','item','Bank','AUTHORISED','[]');
   INSERT INTO "BankSyncBinding" ("id","connectionId","remoteAccountId","creditCardId") VALUES ('binding','connection','remote-card','card');
   INSERT INTO "Store" ("id","name","normalizedName") VALUES ('steam','Steam','steam')`);
	}, 120000);
	afterAll(async () => {
		await sql?.closeDatabase();
	});

	test("a marketplace is the store even when the bank names the restaurant, whose CNPJ it never takes", async () => {
		await sync(
			purchase("ifood", "Ifd*57.377.537 Wirley", {
				counterpartyName: "Restaurante Teste",
				counterpartyTaxId: "11.222.333/0001-81",
			}),
		);
		expect(await storeOf("ifood")).toBe("iFood");
		const { learnStoreTaxIds } = await import("~/modules/stores/application/store-tax-ids");
		await learnStoreTaxIds("owner");
		expect(await sql.queryRaw(`SELECT 1 FROM "StoreTaxId"`)).toHaveLength(0);
	});

	test("groups by description and suggests from marketplace, history and catalog", async () => {
		await sync(purchase("ml", "MERCADOLIVRE*ZYCO"));
		await forgetStore("ml");
		await sync(purchase("known", "Menor Preco", { counterpartyName: "Menor Preço" }));
		await sync(purchase("unknown", "MENOR  PRECO"));
		await sync(purchase("steam", "Pag*Steam"));
		await sync(purchase("person", "60.813.529 Fulano"));
		expect((await groupOf("mercadolivre*zyco"))?.suggestion).toEqual({
			source: "MARKETPLACE",
			storeName: "Mercado Livre",
		});
		expect(await groupOf("menor preco")).toMatchObject({
			purchases: 1,
			suggestion: { source: "HISTORY", storeName: "Menor Preço" },
		});
		expect((await groupOf("pag*steam"))?.suggestion).toEqual({ source: "CATALOG", storeName: "Steam" });
		expect(await groupOf("60.813.529 fulano")).toMatchObject({ aiEligible: false, suggestion: null });
		expect((await missing.listMissingStores("other")).groups).toEqual([]);
	});

	test("accepting fills only the empty purchases, is not an edit and names the next ones", async () => {
		await sync(purchase("posto-1", "Posto 394"));
		const repeated = purchase("posto-2", "POSTO 394");
		await sync(repeated);
		await sync(purchase("posto-3", "Posto 394", { counterpartyName: "Escolhida" }));
		const rule = await missing.applyStoreRule("owner", {
			description: "Posto 394",
			storeName: "Posto do Zé",
		});
		expect(rule.purchases).toBe(2);
		expect([await storeOf("posto-1"), await storeOf("posto-2"), await storeOf("posto-3")]).toEqual([
			"Posto do Zé",
			"Posto do Zé",
			"Escolhida",
		]);
		expect(await groupOf("posto 394")).toBeUndefined();
		// A later correction of the bank still applies by itself instead of going to review.
		expect(await sync({ ...repeated, time: "10:00:00" })).toBe("imported");
		expect(await storeOf("posto-2")).toBe("Posto do Zé");
		await sync(purchase("posto-4", "Posto 394"));
		expect(await storeOf("posto-4")).toBe("Posto do Zé");
		await expect(missing.removeStoreRule("other", rule.id)).rejects.toThrow("Regra não encontrada");
		await missing.removeStoreRule("owner", rule.id);
		await sync(purchase("posto-5", "Posto 394"));
		expect([await storeOf("posto-4"), await storeOf("posto-5")]).toEqual(["Posto do Zé", null]);
	});

	test("one rule per establishment covers whatever follows its name, and a longer or ignored one wins", async () => {
		await sync(purchase("bakery-1", "Padaria Boa Vista"));
		await sync(purchase("bakery-2", "PADARIA BOA VISTA .JOAO PESSO BRA"));
		await sync(purchase("bakery-3", "Padaria Boa Vista Centro"));
		await sync(purchase("bakery-other", "Padaria Trigal"));
		await missing.applyStoreRule("owner", { description: "Padaria Boa Vista Centro", storeName: null });
		const rule = await missing.applyStoreRule("owner", {
			description: "PADARIA BOA VISTA .JOAO PESSO BRA",
			storeName: "Padaria Boa Vista",
		});
		expect(rule.purchases).toBe(2);
		expect((await missing.listMissingStores("owner")).rules).toContainEqual({
			description: "padaria boa vista",
			id: rule.id,
			position: "STARTS",
			storeName: "Padaria Boa Vista",
		});
		expect(await groupOf("padaria boa vista")).toBeUndefined();
		await sync(purchase("bakery-4", "Pag*Padaria Boa Vista Filial"));
		await sync(purchase("bakery-5", "Padaria Boa Vista Centro"));
		expect([
			await storeOf("bakery-1"),
			await storeOf("bakery-2"),
			await storeOf("bakery-4"),
			await storeOf("bakery-3"),
			await storeOf("bakery-5"),
			await storeOf("bakery-other"),
		]).toEqual(["Padaria Boa Vista", "Padaria Boa Vista", "Padaria Boa Vista", null, null, null]);
	});

	test("without a chosen position the rule uses the store's name where it literally appears", async () => {
		await sync(purchase("natural-exact", "Farmácia Central"));
		await sync(purchase("natural-ends", "Filial Centro Padaria Nova"));
		await sync(purchase("natural-contains", "Loja Mercado Bom Shopping"));
		const exact = await missing.applyStoreRule("owner", {
			description: "Farmácia Central",
			storeName: "Farmácia Central",
		});
		const ends = await missing.applyStoreRule("owner", {
			description: "Filial Centro Padaria Nova",
			storeName: "Padaria Nova",
		});
		const contains = await missing.applyStoreRule("owner", {
			description: "Loja Mercado Bom Shopping",
			storeName: "Mercado Bom",
		});
		const rules = (await missing.listMissingStores("owner")).rules;
		expect(rules).toContainEqual({
			description: "farmacia central",
			id: exact.id,
			position: "EXACT",
			storeName: "Farmácia Central",
		});
		expect(rules).toContainEqual({
			description: "padaria nova",
			id: ends.id,
			position: "ENDS",
			storeName: "Padaria Nova",
		});
		expect(rules).toContainEqual({
			description: "mercado bom",
			id: contains.id,
			position: "CONTAINS",
			storeName: "Mercado Bom",
		});
		// A rule at the end of the name covers every description ending with the store's name, not ones before it.
		await sync(purchase("natural-ends-next", "Unidade Sul Padaria Nova"));
		await sync(purchase("natural-ends-before", "Padaria Nova Centro"));
		expect(await storeOf("natural-ends-next")).toBe("Padaria Nova");
		expect(await storeOf("natural-ends-before")).toBeNull();
		// A processor prefix is part of the description, so the store's name is at the end, not the beginning.
		const steam = await missing.applyStoreRule("owner", {
			description: "Pag*Steam",
			storeName: "Steam",
		});
		expect((await missing.listMissingStores("owner")).rules).toContainEqual({
			description: "steam",
			id: steam.id,
			position: "ENDS",
			storeName: "Steam",
		});
		await sync(purchase("natural-steam-installment", "Pag*Steam 2/2"));
		await sync(purchase("natural-steam-before", "Steam Games"));
		expect(await storeOf("natural-steam-installment")).toBe("Steam");
		expect(await storeOf("natural-steam-before")).toBeNull();
		// When the store's name is not literally there, only the description itself matches.
		const created = await missing.applyStoreRule("owner", {
			description: "Casa Tudo",
			storeName: "CasaTudo",
		});
		expect((await missing.listMissingStores("owner")).rules).toContainEqual({
			description: "casa tudo",
			id: created.id,
			position: "EXACT",
			storeName: "CasaTudo",
		});
		await sync(purchase("natural-casa-other", "Casa Tudo 2"));
		expect(await storeOf("natural-casa-other")).toBeNull();
		// Choosing the position keeps the whole description as the pattern.
		const chosen = await missing.applyStoreRule("owner", {
			description: "Unidade Sul Padaria Nova",
			position: "STARTS",
			storeName: "Padaria Nova",
		});
		expect((await missing.listMissingStores("owner")).rules).toContainEqual({
			description: "unidade sul padaria nova",
			id: chosen.id,
			position: "STARTS",
			storeName: "Padaria Nova",
		});
	});

	test("a pattern the user noticed holds for them at once and for everybody after the review", async () => {
		const { learnStoreTaxIds } = await import("~/modules/stores/application/store-tax-ids");
		const { storeNameForDescription } = await import("~/modules/stores/application/store-rules");
		const { reviewStoreProposal } = await import("~/modules/stores/application/store-proposals");
		await sql.executeRaw(
			`INSERT INTO "user" ("id","email","name","role") VALUES ('admin','admin@example.test','Admin','ADMIN')`,
		);
		await sync(purchase("rappi-1", "Rpp*Pizzaria Um"));
		await sync(purchase("rappi-2", "RPP *Pizzaria Dois 1/2"));
		const rule = await missing.applyStoreRule("owner", {
			description: "Rpp*",
			pattern: true,
			storeName: "Rappi",
		});
		expect(rule).toMatchObject({ purchases: 2, suggested: true });
		// The restaurant the bank names neither takes the purchase nor gives its CNPJ to the platform.
		await sync(
			purchase("rappi-3", "Rpp*Pizzaria Tres", {
				counterpartyName: "Pizzaria Tres",
				counterpartyTaxId: "11.444.777/0001-61",
			}),
		);
		expect(await storeOf("rappi-3")).toBe("Rappi");
		await learnStoreTaxIds("owner");
		expect(await sql.queryRaw(`SELECT 1 FROM "StoreTaxId" WHERE "taxId"='11444777000161'`)).toHaveLength(
			0,
		);
		expect(await storeNameForDescription("other", "Rpp*Outra")).toBeNull();
		const [proposal] = await sql.queryRaw<{ id: string; pattern: string; position: string }>(
			`SELECT "id","payload"->>'pattern' AS "pattern","payload"->>'position' AS "position" FROM "StoreProposal" WHERE "kind"='PATTERN'`,
		);
		expect(proposal.pattern).toBe("rpp*");
		expect(proposal.position).toBe("CONTAINS");
		await reviewStoreProposal("admin", proposal.id, "APPROVE");
		expect(await storeNameForDescription("other", "Rpp*Outra")).toBe("Rappi");
		// Already shared: the rule is created without another suggestion.
		expect(
			await missing.applyStoreRule("other", {
				description: "RPP *",
				pattern: true,
				storeName: "Rappi",
			}),
		).toMatchObject({ suggested: false });
		const { listSharedPatterns, removeStorePattern } =
			await import("~/modules/stores/application/store-rules");
		const shared = await listSharedPatterns();
		expect(shared).toContainEqual({
			pattern: "rpp*",
			position: "CONTAINS",
			storeName: "Rappi",
			system: false,
		});
		expect(shared).toContainEqual({
			pattern: "ifd*",
			position: "STARTS",
			storeName: "iFood",
			system: true,
		});
		await removeStorePattern("rpp*");
		await expect(removeStorePattern("ifd*")).rejects.toThrow("não encontrada");
		expect(await storeNameForDescription("owner", "Rpp*Outra")).toBe("Rappi");
		await sql.executeRaw(`DELETE FROM "StoreRule" WHERE "userId"='other'`);
		expect(await storeNameForDescription("other", "Rpp*Outra")).toBeNull();
		for (const description of ["Pag*", "ab"])
			await expect(
				missing.applyStoreRule("owner", { description, pattern: true, storeName: "Rappi" }),
			).rejects.toThrow("amplo demais");
		await expect(
			missing.applyStoreRule("owner", {
				description: "Rpp*",
				position: "MIDDLE" as never,
				storeName: "Rappi",
			}),
		).rejects.toThrow("Posição inválida");
	});

	test("ignoring a description hides it without giving it a store", async () => {
		await sync(purchase("ignored", "Diversos"));
		const { id } = await missing.applyStoreRule("owner", { description: "Diversos", storeName: null });
		expect(await groupOf("diversos")).toBeUndefined();
		expect(await storeOf("ignored")).toBeNull();
		// Ignoring also keeps the marketplace from filling a new purchase of that description.
		const marketplace = await missing.applyStoreRule("owner", {
			description: "Mercadolivre*Mercadol",
			storeName: null,
		});
		await sync(purchase("ignored-marketplace", "Mercadolivre*Mercadol 5/5"));
		expect(await storeOf("ignored-marketplace")).toBeNull();
		await missing.removeStoreRule("owner", marketplace.id);
		await missing.removeStoreRule("owner", id);
		expect(await groupOf("diversos")).toBeDefined();
	});

	test("AI sees only unexplained descriptions of the user, never one that may name a person, and writes nothing", async () => {
		const { suggestStores } = await import("~/modules/ai/application/store-suggestions");
		const { createAiGateway } = await import("~/modules/ai/application/ai-gateway");
		const { FakeProvider } = await import("~/modules/ai/infra/FakeProvider");
		await sync(purchase("ai-1", "Stm Games Br"));
		await sync(purchase("ai-2", "Xpto 99"));
		const provider = new FakeProvider({
			object: request => ({
				results: (JSON.parse(String(request.input)).names as { index: number; name: string }[]).map(
					({ index, name }) => ({
						confidence: name.startsWith("Stm") ? 0.9 : 0.2,
						index,
						name: "steam",
					}),
				),
			}),
		});
		const overrides = { gateway: createAiGateway({ provider: () => provider }) };
		const suggestions = await suggestStores(
			"owner",
			["stm games br", "xpto 99", "60.813.529 fulano", "pag*steam", "de outra pessoa"],
			overrides,
		);
		expect(suggestions).toEqual([{ isNew: false, key: "stm games br", storeName: "Steam" }]);
		const sent = String(provider.objectRequests[0]?.input);
		expect(sent).toContain("Stm Games Br");
		expect(sent).not.toContain("Fulano");
		expect(sent).not.toContain("outra pessoa");
		expect(await storeOf("ai-1")).toBeNull();
		expect(await suggestStores("other", ["stm games br"], overrides)).toEqual([]);
		expect(provider.objectRequests).toHaveLength(1);
	});
});
