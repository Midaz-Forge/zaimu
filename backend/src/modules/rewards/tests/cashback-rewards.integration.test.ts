import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import type { CashbackRule } from "@zaimu/finance/cashback-rules";
import { newBookPurchase, resizePurchaseCashback } from "@zaimu/finance/credit-book";
import type { CashbackYield } from "@zaimu/finance/institution-card-rules";
import { requireFixtureUrl } from "../../../../../scripts/testing/fixture";
import type { CashbackProgramInput } from "../application/cashback-actions";

process.env.DATABASE_URL = requireFixtureUrl("DATABASE_URL");
process.env.REDIS_URL = requireFixtureUrl("CACHE_TEST_REDIS_URL");
process.env.BETTER_AUTH_SECRETS = "1:local-cashback-rewards-secret-123456789";
process.env.BETTER_AUTH_URL = "http://localhost:3333";

const sql = await import("~/shared/infra/sql");
const { queryRaw, withRawTransaction, withTransaction } = sql;
const { mutateCreditBook } = await import("~/modules/creditCards/application/normalized-credit-book");
const { rewardSnapshot } = await import("~/modules/creditCards/application/cashback-snapshot");
const { createNormalizedRefund, deleteNormalizedRefund, editNormalizedRefund } =
	await import("~/modules/creditCards/application/normalized-refunds");
const { persistImportItem } = await import("~/modules/transaction-imports/application/import-service");
const { deleteTransactionsById } =
	await import("~/modules/transactions/application/delete-linked-transactions");
const { getAccountBalancesAtDates } =
	await import("~/modules/accounts/application/get-monetary-balances-at-dates");
const { ownView } = await import("~/modules/auth/view-context");
const { listTransactionsPage } = await import("~/modules/transactions/application/list-transactions-page");
const actions = await import("../application/cashback-actions");
const { refreshCashback } = await import("../application/reconcile-cashback");
const { remindDueCashback, settleCashback } = await import("../application/settle-cashback");

const originalFetch = globalThis.fetch;
const OWNER = "owner";

const rule = (patch: Partial<CashbackRule>): CashbackRule => ({
	cumulative: false,
	destinationType: "REWARDS",
	estimatedDays: null,
	id: crypto.randomUUID(),
	name: "Mercado Livre",
	paymentScope: "ANY",
	rate: 3,
	stores: ["Mercado Livre"],
	...patch,
});
/** Default institution cashback used by tests that expect a 0,5% fallback on card purchases. */
const defaultRule = rule({
	destinationType: "REWARDS",
	id: "institution-cashback",
	name: "Padrão",
	paymentScope: "INSTITUTION_CARD",
	rate: 0.5,
	stores: [],
});
const institutionRules = (cashbackRules: CashbackRule[], cashbackYield: CashbackYield | null = null) =>
	queryRaw(`UPDATE "FinancialInstitution" SET "creditCardRules"=$1::json WHERE "id"='mp'`, [
		JSON.stringify({ cashback: null, cashbackRules, cashbackYield, workingDueDate: false }),
	]);
/** Rules of the Meli+ profile, active since February. */
const setProfileRules = (
	profileId: string,
	cashbackRules: CashbackRule[],
	cashbackYield: CashbackYield | null = null,
) =>
	queryRaw(`UPDATE "FinancialInstitutionProfile" SET "creditCardRules"=$1::json WHERE "id"=$2`, [
		JSON.stringify({ cashback: null, cashbackRules, cashbackYield, workingDueDate: false }),
		profileId,
	]);
const setRules = (cashbackRules: CashbackRule[], cashbackYield: CashbackYield | null = null) =>
	setProfileRules("meli-plus", cashbackRules, cashbackYield);

async function buy(
	input: {
		card?: string;
		currency?: string;
		date?: string;
		store?: string | null;
		total?: number;
	} = {},
) {
	const { card = "mp-card", currency, date = "2026-03-02", store = "Mercado Livre", total = 100 } = input;
	return mutateCreditBook(OWNER, card, async book => {
		const purchase = newBookPurchase(book, {
			description: "Fone",
			installments: 1,
			purchaseDate: date,
			storeName: store,
			totalAmount: total,
			...(currency ? { currency, exchangeRate: 5, originalAmount: total / 5 } : {}),
			...(await rewardSnapshot({ id: card }, total, "BRL", date, OWNER)),
		});
		return purchase.id;
	});
}
const edit = (card: string, id: string, change: (p: Record<string, unknown>) => void) =>
	mutateCreditBook(OWNER, card, book => {
		change(book.purchases.find(p => p.id === id) as unknown as Record<string, unknown>);
	});
const resize = (id: string, cents: number) =>
	mutateCreditBook(OWNER, "mp-card", book => {
		const purchase = book.purchases.find(p => p.id === id)!;
		purchase.totalAmountCents = cents;
		purchase.installmentAmountsCents = [cents];
		for (const installment of book.installments.filter(i => i.purchaseId === id))
			installment.amountCents = cents;
		resizePurchaseCashback(purchase, 10000);
	});
async function pay(input: { account?: string; date?: string; store?: string | null; total?: number } = {}) {
	const { account = "mp-checking", date = "2026-03-02", store = "Mercado Livre", total = 100 } = input;
	const id = crypto.randomUUID();
	await withRawTransaction(async query => {
		await query(
			`INSERT INTO "Transaction" ("id","userId","type","amount","date","originFinancialAccountId","storeName") VALUES ($1,$2,'EXPENSE',$3,$4,$5,$6)`,
			[id, OWNER, total, date, account, store],
		);
		await refreshCashback(query, OWNER, [{ rematch: true, source: { transactionId: id } }]);
	});
	return id;
}
const importIncome = (accountId: string, amount: number, date: string) =>
	withTransaction(tx =>
		persistImportItem(
			tx,
			{
				amount,
				date: new Date(`${date}T00:00:00Z`),
				description: "Cashback recebido",
				destinationFinancialAccountId: accountId,
				externalId: null,
				id: crypto.randomUUID(),
				isHidden: false,
				isReconciled: false,
				originFinancialAccountId: null,
				paymentCreditCardId: null,
				reconciledImportItemId: null,
				reconciledTransactionId: null,
				storeName: null,
				time: null,
				transferCounterpartExternalId: null,
				type: "INCOME",
			},
			[],
			accountId,
			OWNER,
		),
	);
const rewardsOf = (creditPurchaseId: string) => actions.listCashback(OWNER, { creditPurchaseId });
const cardCashback = async (id: string) =>
	(
		await queryRaw<{ amount: number | null }>(
			`SELECT "cashbackAmount"::float8 AS "amount" FROM "CreditPurchaseRecord" WHERE "id"=$1`,
			[id],
		)
	)[0]?.amount;
/** Cashback entries of an account. */
const entries = (accountId: string) =>
	queryRaw<{ amount: number; date: string; type: string }>(
		`SELECT "type"::text AS "type","amount"::float8 AS "amount",to_char("date",'YYYY-MM-DD') AS "date" FROM "Transaction" WHERE ("destinationFinancialAccountId"=$1 OR "originFinancialAccountId"=$1) AND "description" ILIKE '%cashback%' ORDER BY "date","type" DESC,"amount"`,
		[accountId],
	);
const balance = async (accountId: string, assetCode: string, date = "2026-12-31") =>
	Number(
		(await getAccountBalancesAtDates(OWNER, [new Date(`${date}T00:00:00Z`)])).find(
			row => row.accountId === accountId && row.assetCode === assetCode,
		)?.balance ?? 0,
	);
const statement = async (accountId: string) =>
	(
		await listTransactionsPage(OWNER, { financialAccountId: accountId, limit: 100 }, ownView(OWNER))
	).days.flatMap(day => day.transactions) as Array<Record<string, unknown> & { id: string }>;
const dateOf = (value: unknown) => (value instanceof Date ? value.toISOString() : String(value)).slice(0, 10);
const asOwner = (creditPurchaseId: string, program: Partial<CashbackProgramInput>) =>
	withRawTransaction(query =>
		actions.addCashbackPrograms(query, OWNER, { creditPurchaseId }, [
			{ accountId: "meliuz", estimatedDays: 60, rate: 2, ...program },
		]),
	);

beforeAll(async () => {
	globalThis.fetch = (async () => {
		throw new Error("Unexpected external request in cashback integration");
	}) as unknown as typeof fetch;
	await sql.executeRaw(`
 INSERT INTO "Asset" ("code","kind","name","decimals","quoteProvider") VALUES ('BRL','FIAT','Real',2,NULL),('USDC','CRYPTO','USD Coin',6,'coinbase:USDC') ON CONFLICT ("code") DO UPDATE SET "quoteProvider"=EXCLUDED."quoteProvider","decimals"=EXCLUDED."decimals";
 INSERT INTO "user" ("id","email","name") VALUES ('owner','owner@example.test','Owner'),('friend','friend@example.test','Friend');
 INSERT INTO "FinancialInstitution" ("id","name","normalizedName","status") VALUES ('mp','Mercado Pago','mercado pago','APPROVED'),('nu','Nubank','nubank','APPROVED'),('mz','Méliuz','méliuz','APPROVED');
 INSERT INTO "FinancialInstitutionProfile" ("id","institutionId","name","isDefault","creditCardRules") VALUES ('mp-default','mp','Padrão',true,NULL),('meli-plus','mp','Meli+',false,NULL);
 INSERT INTO "UserFinancialInstitution" ("id","userId","institutionId") VALUES ('link','owner','mp');
 INSERT INTO "UserInstitutionProfileChange" ("id","linkId","profileId","effectiveDate") VALUES ('change','link','meli-plus','2026-02-01');
 INSERT INTO "FinancialAccount" ("id","userId","name","type","institutionId","yieldCurrency") VALUES
 ('mp-card-account','owner','Cartão MP','CREDIT_CARD','mp','BRL'),('nu-card-account','owner','Cartão Nu','CREDIT_CARD','nu','BRL'),
 ('mp-checking','owner','Conta MP','CHECKING','mp','BRL'),('nu-checking','owner','Conta Nu','CHECKING','nu','BRL'),('meliuz','owner','Méliuz','REWARDS','mz','BRL');
 INSERT INTO "FinancialAccountAsset" ("financialAccountId","assetCode","balance") VALUES ('mp-checking','BRL',0),('nu-checking','BRL',0),('meliuz','BRL',0);
 INSERT INTO "RewardsAccount" ("id","financialAccountId","kind","initialBalance","assetCode") VALUES ('meliuz-rewards','meliuz','CASHBACK',0,'BRL');
 INSERT INTO "CreditCard" ("id","financialAccountId","creditLimit","statementDay","dueDay") VALUES ('mp-card','mp-card-account',50000,10,20),('nu-card','nu-card-account',50000,10,20);
 INSERT INTO "CryptoNetwork" ("id","name","normalizedName","status") VALUES ('net-test','Rede teste','rede teste','APPROVED');
 INSERT INTO "Store" ("id","name","normalizedName") VALUES ('ml','Mercado Livre','mercado livre'),('amazon','Amazon','amazon');
 INSERT INTO "Store" ("id","name","normalizedName","mergedIntoId") VALUES ('ml-alias','MercadoLivre BR','mercadolivre br','ml');
 INSERT INTO "CurrencyRateSnapshot" ("date","baseCurrency","rates") VALUES ('2026-03-02','BRL','{"BRL":1,"USD":0.2}'),('2026-03-02','USD','{"USD":1,"BRL":5}');
 INSERT INTO "AssetQuoteSnapshot" ("id","assetCode","quoteCurrency","date","price","sourceTime","provider") VALUES ('usdc-quote','USDC','USD','2026-03-02',1,'2026-03-02T00:00:00Z','coinbase:USDC');`);
}, 120000);
beforeEach(async () => {
	await setRules([]);
	await setProfileRules("mp-default", []);
	await sql.executeRaw(`UPDATE "FinancialInstitution" SET "creditCardRules"=NULL WHERE "id" IN ('mp','nu'); UPDATE "CreditCard" SET "cardTier"=NULL WHERE "id" IN ('mp-card','nu-card'); DELETE FROM "CashbackReward"; DELETE FROM "CashbackRefresh"; DELETE FROM "AppNotification"; DELETE FROM "CreditPurchaseRecord"; DELETE FROM "Transaction";
	DELETE FROM "Loan"; DELETE FROM "DetachedRewardCredit";
	DELETE FROM "FinancialAccount" WHERE "id" NOT IN ('mp-card-account','nu-card-account','mp-checking','nu-checking','meliuz')`);
});
afterAll(async () => {
	globalThis.fetch = originalFetch;
	await sql.closeDatabase();
});

describe("institution rules", () => {
	test("the profile active on the purchase date decides the rule and a more specific rule replaces the default", async () => {
		await setProfileRules("mp-default", [defaultRule]);
		await setRules([rule({ destinationType: "CHECKING" }), defaultRule]);
		const before = await buy({ date: "2026-01-15" });
		const member = await buy();
		const elsewhere = await buy({ store: "Padaria" });

		expect((await rewardsOf(before)).map(row => [row.expectedAmount, row.status])).toEqual([
			["0.50", "CONFIRMED"],
		]);
		expect((await rewardsOf(member)).map(row => [row.expectedAmount, row.status])).toEqual([
			["3.00", "CONFIRMED"],
		]);
		expect((await rewardsOf(elsewhere)).map(row => [row.expectedAmount, row.status])).toEqual([
			["0.50", "CONFIRMED"],
		]);
		expect(await entries("mp-checking")).toEqual([{ amount: 3, date: "2026-03-02", type: "INCOME" }]);
	});

	test("international purchases use the international rate", async () => {
		await setRules([
			rule({
				destinationType: "CHECKING",
				internationalRate: 4,
				paymentScope: "INSTITUTION_CARD",
				rate: 1.3,
				stores: [],
			}),
		]);
		const national = await buy();
		const international = await buy({ currency: "USD" });
		expect((await rewardsOf(national)).map(row => row.expectedAmount)).toEqual(["1.30"]);
		expect((await rewardsOf(international)).map(row => row.expectedAmount)).toEqual(["4.00"]);
	});

	test("global cashback yield accrues on credited rule rewards from the credit date", async () => {
		await setRules([defaultRule], { fixedRate: 10, period: "MONTHLY" });
		const id = await buy();
		const [reward] = await rewardsOf(id);
		expect(reward!.expectedAmount).toBe("0.50");
		expect(await balance(reward!.destinationAccountId, "BRL", "2026-04-01")).toBe(0.5);
		expect(await balance(reward!.destinationAccountId, "BRL", "2026-04-02")).toBe(0.55);
		expect(await balance(reward!.destinationAccountId, "BRL", "2026-05-02")).toBe(0.605);
	});

	test("card tiers qualify rules and stack the subscription onto the card's own rate", async () => {
		const defaultRules = {
			cardTiers: ["Gold", "Platinum"],
			cashback: null,
			cashbackRules: [
				rule({
					cardTiers: ["Platinum"],
					destinationType: "CHECKING",
					name: "Platinum",
					rate: 0.5,
				}),
			],
			workingDueDate: false,
		};
		const mais = {
			...defaultRules,
			cashbackRules: [
				...defaultRules.cashbackRules,
				rule({
					cardTiers: ["Platinum"],
					cumulative: true,
					destinationType: "CHECKING",
					name: "PicPay Mais Platinum",
					rate: 0.3,
				}),
				rule({
					cardTiers: ["Gold"],
					cumulative: true,
					destinationType: "CHECKING",
					name: "PicPay Mais Gold",
					rate: 0.5,
				}),
			],
		};
		await queryRaw(
			`UPDATE "FinancialInstitutionProfile" SET "creditCardRules"=$1::json WHERE "id"='mp-default'`,
			[JSON.stringify(defaultRules)],
		);
		await queryRaw(
			`UPDATE "FinancialInstitutionProfile" SET "creditCardRules"=$1::json WHERE "id"='meli-plus'`,
			[JSON.stringify(mais)],
		);
		await queryRaw(`UPDATE "CreditCard" SET "cardTier"='Platinum' WHERE "id"='mp-card'`);
		// Before the subscription: only Platinum earns, 0.5% from the card rule.
		const before = await buy({ date: "2026-01-15" });
		expect((await rewardsOf(before)).map(row => [row.rate, row.status])).toEqual([[0.5, "CONFIRMED"]]);
		// With the subscription: Platinum card 0.5% + subscription 0.3% = 0.8%.
		const platinum = await buy();
		expect((await rewardsOf(platinum)).map(row => row.rate).toSorted()).toEqual([0.3, 0.5]);
		expect(await entries("mp-checking")).toEqual([
			{ amount: 0.5, date: "2026-01-15", type: "INCOME" },
			{ amount: 0.3, date: "2026-03-02", type: "INCOME" },
			{ amount: 0.5, date: "2026-03-02", type: "INCOME" },
		]);
		// Gold card: no card rule, only the subscription's 0.5%.
		await queryRaw(`UPDATE "CreditCard" SET "cardTier"='Gold' WHERE "id"='mp-card'`);
		const gold = await buy();
		expect((await rewardsOf(gold)).map(row => row.rate)).toEqual([0.5]);
		// Without a tier no tier rule applies (the card's own reward is now none).
		await queryRaw(`UPDATE "CreditCard" SET "cardTier"=NULL WHERE "id"='mp-card'`);
		expect(await rewardsOf(await buy())).toEqual([]);
	});

	test("institution cashback rules stay active when the profile adds its own, and same-id rules override in place", async () => {
		const baseBlack = rule({
			cardTiers: ["Black"],
			destinationType: "CHECKING",
			id: "base-black",
			name: "Black",
			rate: 1.2,
		});
		const basePlatinum = rule({
			cardTiers: ["Platinum"],
			destinationType: "CHECKING",
			id: "base-platinum",
			name: "Platinum",
			rate: 0.5,
		});
		await queryRaw(`UPDATE "FinancialInstitution" SET "creditCardRules"=$1::json WHERE "id"='mp'`, [
			JSON.stringify({
				cardTiers: ["Black", "Platinum"],
				cashback: null,
				cashbackRules: [baseBlack, basePlatinum],
				workingDueDate: false,
			}),
		]);
		const profile = (cashbackRules: CashbackRule[]) =>
			queryRaw(
				`UPDATE "FinancialInstitutionProfile" SET "creditCardRules"=$1::json WHERE "id"='meli-plus'`,
				[JSON.stringify({ cashback: null, cashbackRules, workingDueDate: false })],
			);
		await profile([
			rule({
				cardTiers: ["Platinum"],
				cumulative: true,
				destinationType: "CHECKING",
				id: "mais-platinum",
				name: "PicPay Mais Platinum",
				rate: 0.3,
			}),
		]);
		await queryRaw(`UPDATE "CreditCard" SET "cardTier"='Platinum' WHERE "id"='mp-card'`);
		const platinum = await buy();
		expect((await rewardsOf(platinum)).map(row => row.rate).toSorted()).toEqual([0.3, 0.5]);
		// The institution's Black rule is untouched by the profile's addition.
		await queryRaw(`UPDATE "CreditCard" SET "cardTier"='Black' WHERE "id"='mp-card'`);
		expect((await rewardsOf(await buy())).map(row => row.rate)).toEqual([1.2]);
		// A profile rule with the same id replaces the institution's rule instead of duplicating it.
		await profile([{ ...basePlatinum, rate: 0.8 }]);
		await queryRaw(`UPDATE "CreditCard" SET "cardTier"='Platinum' WHERE "id"='mp-card'`);
		expect((await rewardsOf(await buy())).map(row => row.rate)).toEqual([0.8]);
		await queryRaw(`UPDATE "CreditCard" SET "cardTier"='Black' WHERE "id"='mp-card'`);
		expect((await rewardsOf(await buy())).map(row => row.rate)).toEqual([1.2]);
	});

	test("a cumulative rule adds to the default rule and a merged store still matches", async () => {
		await institutionRules([defaultRule]);
		await setRules([
			rule({ cumulative: true, destinationType: "CHECKING", stores: ["MercadoLivre BR"] }),
		]);
		const id = await buy();
		const rewards = await rewardsOf(id);
		expect(rewards.map(row => [row.rate, row.status]).toSorted()).toEqual([
			[0.5, "CONFIRMED"],
			[3, "CONFIRMED"],
		]);
		expect(await balance("mp-checking", "BRL")).toBe(3);
	});

	test("each payment method has its own rate, including other institutions' cards and accounts", async () => {
		await setRules([
			rule({ destinationType: "CHECKING", rate: 3 }),
			rule({ destinationType: "CHECKING", paymentScope: "INSTITUTION_ACCOUNT", rate: 5 }),
		]);
		await buy({ card: "nu-card" });
		await pay({ total: 200 });
		await pay({ account: "nu-checking" });
		await pay({ store: null });
		expect((await entries("mp-checking")).map(row => row.amount)).toEqual([3, 3, 10]);
	});

	test("a payment in another currency is credited in the currency of the destination account", async () => {
		await setRules([rule({ destinationType: "CHECKING" })]);
		await sql.executeRaw(`
 INSERT INTO "Asset" ("code","kind","name","decimals") VALUES ('USD','FIAT','Dólar',2) ON CONFLICT ("code") DO NOTHING;
 INSERT INTO "FinancialAccount" ("id","userId","name","type","institutionId","yieldCurrency") VALUES ('nu-dollar','owner','Conta dólar','CHECKING','nu','USD');
 INSERT INTO "FinancialAccountAsset" ("financialAccountId","assetCode","balance") VALUES ('nu-dollar','USD',0);
 INSERT INTO "Transaction" ("id","userId","type","amount","currency","bookingCurrency","date","originFinancialAccountId","storeName") VALUES ('dollar-purchase','owner','EXPENSE',100,'USD','USD','2026-03-02','nu-dollar','Mercado Livre')`);
		await withRawTransaction(query =>
			refreshCashback(query, OWNER, [{ rematch: true, source: { transactionId: "dollar-purchase" } }]),
		);

		const [reward] = await actions.listCashback(OWNER, { transactionId: "dollar-purchase" });
		// 3% of US$ 100 at R$ 5 per dollar.
		expect(reward).toMatchObject({
			assetCode: "BRL",
			destinationAccountId: "mp-checking",
			expectedAmount: "15.00",
		});
		expect(await balance("mp-checking", "BRL")).toBe(15);
		expect(await balance("mp-checking", "USD")).toBe(0);
	});

	test("credits crypto on the configured asset and network by the quote of the purchase date", async () => {
		await setRules([rule({ assetCode: "USDC", destinationType: "CRYPTO", networkId: "net-test" })]);
		const id = await buy();
		const [reward] = await rewardsOf(id);
		// 3% of R$ 100 at R$ 5 per dollar.
		expect(reward).toMatchObject({ assetCode: "USDC", expectedAmount: "0.600000", status: "CONFIRMED" });
		const [account] = await queryRaw<{ institutionId: string; type: string }>(
			`SELECT "type"::text AS "type","institutionId" FROM "FinancialAccount" WHERE "id"=$1`,
			[reward!.destinationAccountId],
		);
		expect(account).toEqual({ institutionId: "mp", type: "CRYPTO" });
		expect(await balance(reward!.destinationAccountId, "USDC")).toBe(0.6);
		await buy();
		expect(await balance(reward!.destinationAccountId, "USDC")).toBe(1.2);
	});

	test("without a quote the purchase is saved and the cashback waits as a draft", async () => {
		await setRules([rule({ assetCode: "USDC", destinationType: "CRYPTO", networkId: "net-test" })]);
		const id = await buy({ date: "2026-03-05" });
		const [reward] = await rewardsOf(id);
		expect(reward).toMatchObject({
			expectedAmount: null,
			sourceAmount: expect.any(String),
			status: "PENDING",
		});
		await expect(actions.confirmCashback(OWNER, reward!.id, {})).rejects.toThrow("quantidade");
		await actions.confirmCashback(OWNER, reward!.id, { amount: "0.61", date: "2026-03-05" });
		expect(await balance(reward!.destinationAccountId, "USDC")).toBe(0.61);
	});

	test("correcting the purchase moves the automatic credit and chooses the rules again", async () => {
		await setRules([rule({ destinationType: "CHECKING" }), defaultRule]);
		const id = await buy();
		await resize(id, 20000);
		expect(await entries("mp-checking")).toEqual([{ amount: 6, date: "2026-03-02", type: "INCOME" }]);
		await edit("mp-card", id, p => {
			p.storeName = "Padaria";
		});
		expect(await entries("mp-checking")).toEqual([]);
		expect((await rewardsOf(id)).map(row => row.expectedAmount)).toEqual(["1.00"]);
		await edit("mp-card", id, p => {
			p.storeName = "Mercado Livre";
		});
		expect(await balance("mp-checking", "BRL")).toBe(6);
		expect((await rewardsOf(id)).map(row => row.expectedAmount)).toEqual(["6.00"]);
	});

	test("a destination restricted to a store is created once and reused across profiles and rates", async () => {
		await setProfileRules("mp-default", [
			rule({ destinationType: "REWARDS", rate: 3, restrictedStore: "Amazon", stores: ["Amazon"] }),
		]);
		await setRules([
			rule({ destinationType: "REWARDS", rate: 5, restrictedStore: "Amazon", stores: ["Amazon"] }),
		]);
		const before = await buy({ date: "2026-01-15", store: "Amazon" });
		const prime = await buy({ date: "2026-03-02", store: "Amazon" });
		const [first] = await rewardsOf(before);
		const [second] = await rewardsOf(prime);
		expect(first).toMatchObject({ expectedAmount: "3.00", status: "CONFIRMED" });
		expect(second).toMatchObject({ expectedAmount: "5.00", status: "CONFIRMED" });
		expect(second!.destinationAccountId).toBe(first!.destinationAccountId);
		expect(await cardCashback(before)).toBeNull();
		expect(await cardCashback(prime)).toBeNull();
		const accounts = await queryRaw<{ id: string; restrictedStoreId: string; type: string }>(
			`SELECT "id","restrictedStoreId","type"::text AS "type" FROM "FinancialAccount" WHERE "userId"=$1 AND "institutionId"='mp' AND "restrictedStoreId"='amazon'`,
			[OWNER],
		);
		expect(accounts).toEqual([
			{ id: first!.destinationAccountId, restrictedStoreId: "amazon", type: "REWARDS" },
		]);
		expect(await balance(first!.destinationAccountId, "BRL")).toBe(8);
	});

	test("a restricted checking destination does not reuse the user's unrestricted checking account", async () => {
		await setRules([
			rule({ destinationType: "CHECKING", restrictedStore: "Amazon", stores: ["Mercado Livre"] }),
		]);
		const id = await buy();
		const [reward] = await rewardsOf(id);
		expect(reward!.destinationAccountId).not.toBe("mp-checking");
		expect(
			await queryRaw<{ restrictedStoreId: string | null; type: string }>(
				`SELECT "restrictedStoreId","type"::text AS "type" FROM "FinancialAccount" WHERE "id"=$1`,
				[reward!.destinationAccountId],
			),
		).toEqual([{ restrictedStoreId: "amazon", type: "CHECKING" }]);
		expect(await entries("mp-checking")).toEqual([]);
		expect(await balance(reward!.destinationAccountId, "BRL")).toBe(3);
	});

	test("a rule by tag rewards matching purchases and follows tag edits", async () => {
		await setRules([
			rule({ destinationType: "CHECKING", rate: 4, stores: [], tags: ["Alimentação"] }),
			defaultRule,
		]);
		const id = await buy();
		expect((await rewardsOf(id)).map(row => row.expectedAmount)).toEqual(["0.50"]);
		await edit("mp-card", id, p => {
			p.tags = ["Alimentação"];
		});
		expect((await rewardsOf(id)).map(row => [row.expectedAmount, row.status])).toEqual([
			["4.00", "CONFIRMED"],
		]);
		expect(await balance("mp-checking", "BRL")).toBe(4);
		await edit("mp-card", id, p => {
			p.tags = ["alimentação"];
		});
		expect(await balance("mp-checking", "BRL")).toBe(4);
		await edit("mp-card", id, p => {
			p.tags = ["Viagem"];
		});
		expect(await entries("mp-checking")).toEqual([]);
		expect((await rewardsOf(id)).map(row => row.expectedAmount)).toEqual(["0.50"]);
	});

	test("changing a rule never rewrites cashback already earned", async () => {
		const original = rule({ destinationType: "CHECKING" });
		await setRules([original]);
		const id = await buy();
		await setRules([{ ...original, rate: 10 }]);
		await edit("mp-card", id, p => {
			p.description = "Outro nome";
		});
		expect(await balance("mp-checking", "BRL")).toBe(3);
	});
});

describe("account statement", () => {
	test("lists a rule cashback and its refund reversal as normal entries", async () => {
		await setRules([rule({ destinationType: "CHECKING" })]);
		const purchaseId = await buy();
		const [reward] = await rewardsOf(purchaseId);
		const accountId = reward!.destinationAccountId;
		expect(await cardCashback(purchaseId)).toBeNull();
		let items = await statement(accountId);
		expect(items).toHaveLength(1);
		expect(items[0]).toMatchObject({
			destinationFinancialAccountId: accountId,
			id: reward!.creditTransactionId,
			type: "INCOME",
		});
		expect(Number(items[0]!.amount)).toBe(3);
		expect(dateOf(items[0]!.date)).toBe("2026-03-02");

		await createNormalizedRefund(
			{ cardId: "mp-card", purchaseId, userId: OWNER },
			{ amount: 50, creditDate: "2026-03-08" },
		);
		items = await statement(accountId);
		expect(items).toHaveLength(2);
		expect(items.map(row => row.type).toSorted()).toEqual(["EXPENSE", "INCOME"]);
		expect(Number(items.find(row => row.type === "EXPENSE")!.amount)).toBe(1.5);
		expect(await balance(accountId, "BRL")).toBe(1.5);
	});

	test("lists loan cashback and detached reward credits in the same statement", async () => {
		const accountId = "meliuz";
		await queryRaw(
			`INSERT INTO "Loan" ("id","userId","lender","principalAmount","interestRate","totalInstallments","installmentAmount","dueDay","startDate","firstDueDate","cashbackAccountId","cashbackAmount","cashbackCurrency")
			 VALUES ('loan-cashback',$1,'Shopee',100,0,1,100,10,'2026-03-05','2026-04-10',$2,2,'BRL')`,
			[OWNER, accountId],
		);
		await queryRaw(
			`INSERT INTO "DetachedRewardCredit" ("id","financialAccountId","amount","date","assetCode") VALUES ('detached-credit',$1,4,'2026-03-06','BRL'),('detached-reversal',$1,-1,'2026-03-07','BRL')`,
			[accountId],
		);
		const items = await statement(accountId);
		const loan = items.find(row => row.id === "cashback:loan:loan-cashback");
		expect(loan).toMatchObject({
			description: "Cashback - Shopee",
			destinationFinancialAccountId: accountId,
			rewardKind: "LOAN",
			type: "INCOME",
		});
		expect(Number(loan?.amount)).toBe(2);
		const detachedCredit = items.find(row => row.id === "cashback:detached:detached-credit");
		expect(detachedCredit).toMatchObject({
			description: "Cashback",
			destinationFinancialAccountId: accountId,
			rewardKind: "DETACHED",
			type: "INCOME",
		});
		expect(Number(detachedCredit?.amount)).toBe(4);
		const detachedReversal = items.find(row => row.id === "cashback:detached:detached-reversal");
		expect(detachedReversal).toMatchObject({
			description: "Estorno de cashback",
			originFinancialAccountId: accountId,
			rewardKind: "DETACHED",
			type: "EXPENSE",
		});
		expect(Number(detachedReversal?.amount)).toBe(1);
	});

	test("a competing rule replaces the card cashback instead of listing two credits", async () => {
		await setRules([rule({ destinationType: "CHECKING" })]);
		const purchaseId = await buy();
		const [reward] = await rewardsOf(purchaseId);
		expect(await cardCashback(purchaseId)).toBeNull();
		const items = await statement(reward!.destinationAccountId);
		expect(items).toHaveLength(1);
		expect(Number(items[0]!.amount)).toBe(3);
		expect(items[0]).toMatchObject({
			id: reward!.creditTransactionId,
			type: "INCOME",
		});
		expect(items[0]).not.toHaveProperty("rewardKind");
	});
});

describe("refunds", () => {
	const context = (purchaseId: string) => ({ cardId: "mp-card", purchaseId, userId: OWNER });

	test("a refund takes back its share of an instant cashback; editing and removing it follow", async () => {
		await setRules([rule({ destinationType: "CHECKING" })]);
		const id = await buy();
		const refund = await createNormalizedRefund(context(id), { amount: 50, creditDate: "2026-03-08" });
		expect(await entries("mp-checking")).toEqual([
			{ amount: 3, date: "2026-03-02", type: "INCOME" },
			{ amount: 1.5, date: "2026-03-08", type: "EXPENSE" },
		]);
		await editNormalizedRefund(context(id), refund.id, { amount: 100 });
		expect(await balance("mp-checking", "BRL")).toBe(0);
		await deleteNormalizedRefund(context(id), refund.id);
		expect(await balance("mp-checking", "BRL")).toBe(3);
	});

	test("a refund lowers a draft, a full one cancels it and only later refunds touch the confirmed value", async () => {
		const id = await buy({ store: "Loja" });
		await asOwner(id, { rate: 10 });
		await createNormalizedRefund(context(id), { amount: 50, creditDate: "2026-03-05" });
		const [draft] = await rewardsOf(id);
		expect(draft).toMatchObject({ expectedAmount: "5.00", status: "PENDING" });
		await actions.confirmCashback(OWNER, draft!.id, { date: "2026-05-01" });
		expect(await balance("meliuz", "BRL")).toBe(5);
		await createNormalizedRefund(context(id), { amount: 25, creditDate: "2026-05-10" });
		expect(await balance("meliuz", "BRL")).toBe(2.5);

		const other = await buy({ store: "Loja" });
		await asOwner(other, {});
		await createNormalizedRefund(context(other), { amount: 100, creditDate: "2026-03-05" });
		expect((await rewardsOf(other))[0]?.status).toBe("CANCELLED");
		expect(await actions.listCashback(OWNER, {})).toEqual([]);
	});
});

describe("programs and drafts", () => {
	test("Méliuz stacks with the rule cashback and stays out of the balance until confirmed", async () => {
		await setRules([defaultRule]);
		const id = await buy();
		await asOwner(id, {});
		expect((await rewardsOf(id)).map(row => row.expectedAmount).toSorted()).toEqual(["0.50", "2.00"]);
		const [draft] = await actions.listCashback(OWNER, {});
		expect(draft).toMatchObject({
			estimatedDate: "2026-05-01",
			expectedAmount: "2.00",
			name: "Méliuz",
			status: "PENDING",
			storeName: "Mercado Livre",
		});
		expect(await balance("meliuz", "BRL")).toBe(0);

		await actions.confirmCashback(OWNER, draft!.id, { amount: "1.87", date: "2026-05-12" });
		expect(await entries("meliuz")).toEqual([{ amount: 1.87, date: "2026-05-12", type: "INCOME" }]);
		await expect(actions.confirmCashback(OWNER, draft!.id, {})).rejects.toThrow("já foi confirmado");
		expect(Number((await rewardsOf(id)).find(row => row.id === draft!.id)?.receivedAmount)).toBe(1.87);
		// What was really received survives a correction of the purchase.
		await resize(id, 50000);
		expect(await balance("meliuz", "BRL")).toBe(1.87);
	});

	test("cancelling, reopening and postponing", async () => {
		const id = await buy();
		const [rewardId] = await asOwner(id, {});
		await actions.cancelCashback(OWNER, rewardId!);
		expect(await actions.listCashback(OWNER, {})).toEqual([]);
		await expect(actions.confirmCashback(OWNER, rewardId!, {})).rejects.toThrow("Reative");
		await actions.reopenCashback(OWNER, rewardId!);
		await actions.postponeCashback(OWNER, rewardId!, "2026-07-01");
		expect((await actions.listCashback(OWNER, {}))[0]?.estimatedDate).toBe("2026-07-01");
		await actions.confirmCashback(OWNER, rewardId!, { date: "2026-07-02" });
		await actions.reopenCashback(OWNER, rewardId!);
		expect(await entries("meliuz")).toEqual([]);
		expect((await rewardsOf(id))[0]?.status).toBe("PENDING");
	});

	test("an imported deposit confirms the only draft with its amount and is kept when the purchase goes", async () => {
		const id = await buy();
		await asOwner(id, {});
		await importIncome("meliuz", 1.5, "2026-05-03");
		expect((await rewardsOf(id))[0]?.status).toBe("PENDING");
		const deposit = await importIncome("meliuz", 2, "2026-05-04");
		expect((await rewardsOf(id))[0]).toMatchObject({ creditTransactionId: deposit, status: "CONFIRMED" });
		expect(await balance("meliuz", "BRL")).toBe(3.5);
		await mutateCreditBook(OWNER, "mp-card", book => {
			book.purchases = book.purchases.filter(p => p.id !== id);
			book.installments = book.installments.filter(i => i.purchaseId !== id);
		});
		expect(await balance("meliuz", "BRL")).toBe(3.5);
		expect(await queryRaw(`SELECT "id" FROM "CashbackReward"`)).toEqual([]);
	});

	test("two drafts of the same amount are left for the user", async () => {
		const [first, second] = [await buy(), await buy()];
		await asOwner(first, {});
		await asOwner(second, {});
		await importIncome("meliuz", 2, "2026-05-04");
		expect(await actions.listCashback(OWNER, {})).toHaveLength(2);
	});

	test("only the owner's deposits and accounts are accepted", async () => {
		const id = await buy();
		const [rewardId] = await asOwner(id, {});
		await expect(actions.confirmCashback("friend", rewardId!, {})).rejects.toThrow("não encontrado");
		const elsewhere = await importIncome("nu-checking", 2, "2026-05-04");
		await expect(
			actions.confirmCashback(OWNER, rewardId!, { transactionId: elsewhere! }),
		).rejects.toThrow("conta que recebe");
		await expect(asOwner(id, { accountId: "mp-card-account" })).rejects.toThrow("não pode receber");
	});
});

describe("removal and worker", () => {
	test("deleting an account purchase removes the cashback it booked", async () => {
		await setRules([rule({ destinationType: "CHECKING" })]);
		const id = await pay();
		expect(await balance("mp-checking", "BRL")).toBe(-97);
		await deleteTransactionsById([id], OWNER);
		expect(await balance("mp-checking", "BRL")).toBe(0);
	});

	test("deleting the credit by hand turns the reward back into a draft", async () => {
		await setRules([rule({ destinationType: "CHECKING" })]);
		const id = await buy();
		const [reward] = await rewardsOf(id);
		await deleteTransactionsById([reward!.creditTransactionId!], OWNER);
		await edit("mp-card", id, p => {
			p.description = "Outro nome";
		});
		expect((await rewardsOf(id))[0]?.status).toBe("PENDING");
		expect(await entries("mp-checking")).toEqual([]);
	});

	test("an edit made through a share is settled by the worker", async () => {
		await setRules([rule({ destinationType: "CHECKING" })]);
		const id = crypto.randomUUID();
		await queryRaw(
			`INSERT INTO "Transaction" ("id","userId","type","amount","date","originFinancialAccountId","storeName") VALUES ($1,$2,'EXPENSE',100,'2026-03-02','nu-checking','Mercado Livre')`,
			[id, OWNER],
		);
		await withRawTransaction(async query => {
			await query(`SELECT set_config('zaimu.request_user','friend',true)`);
			await refreshCashback(query, OWNER, [{ rematch: true, source: { transactionId: id } }]);
		});
		expect(await entries("mp-checking")).toEqual([]);
		await settleCashback();
		expect(await balance("mp-checking", "BRL")).toBe(3);
		expect(await queryRaw(`SELECT "id" FROM "CashbackRefresh"`)).toEqual([]);
	});

	test("asks once on the expected date and again after postponing", async () => {
		const id = await buy();
		const [rewardId] = await asOwner(id, {});
		expect(await remindDueCashback("2026-04-30")).toBe(0);
		expect(await remindDueCashback("2026-05-01")).toBe(1);
		expect(await remindDueCashback("2026-05-02")).toBe(0);
		expect(await queryRaw(`SELECT "type","payload" FROM "AppNotification"`)).toEqual([
			{ payload: { name: "Méliuz", rewardId }, type: "CASHBACK_DUE" },
		]);
		await actions.postponeCashback(OWNER, rewardId!, "2026-06-01");
		expect(await queryRaw(`SELECT "id" FROM "AppNotification"`)).toEqual([]);
		expect(await remindDueCashback("2026-06-01")).toBe(1);
	});
});
