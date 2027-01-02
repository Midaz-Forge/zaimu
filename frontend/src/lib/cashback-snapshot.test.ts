import { expect, test } from "bun:test";
import { IDBFactory } from "fake-indexeddb";

test("guest rewards convert on purchase date to native ISO precision and preserve owner", async () => {
	Object.defineProperty(globalThis, "indexedDB", { configurable: true, value: new IDBFactory() });
	Object.defineProperty(globalThis, "window", {
		configurable: true,
		value: { location: { origin: "http://localhost" } },
	});
	const { localAccounts } = await import("./localStorage");
	const { guestCashbackSnapshot } = await import("./cashback-snapshot");
	const owner = "guest:cashback-currency";
	await localAccounts.put(
		{
			assets: [{ assetCode: "JPY", balance: "0" }],
			createdAt: "2026-01-01",
			id: "reward",
			name: "Reward",
			type: "CASH",
			updatedAt: "2026-01-01",
			userId: "guest",
			yieldCurrency: "JPY",
		},
		"reward",
		owner,
	);
	const calls: string[][] = [];
	const result = await guestCashbackSnapshot(
		{ cashbackAccountId: "reward", cashbackRate: 1 },
		100,
		"USD",
		"2026-01-02",
		{
			owner,
			rate: async (date, from, to) => {
				calls.push([date, from, to]);
				return 149.95;
			},
		},
	);
	expect(result).toMatchObject({ cashbackAmount: 150, cashbackCurrency: "JPY" });
	expect(calls).toEqual([["2026-01-02", "USD", "JPY"]]);
	const points = await guestCashbackSnapshot(
		{
			cashbackAccountId: "reward",
			cashbackRate: 1.2,
			cashbackSpendAmount: 1,
			cashbackSpendCurrency: "USD",
		},
		500,
		"BRL",
		"2026-01-02",
		{
			owner,
			rate: async (date, from, to) => {
				calls.push([date, from, to]);
				return 0.2;
			},
		},
	);
	expect(points).toMatchObject({ cashbackAmount: 120, cashbackCurrency: "JPY" });
	expect(calls.at(-1)).toEqual(["2026-01-02", "BRL", "USD"]);
	const international = await guestCashbackSnapshot(
		{ cashbackAccountId: "reward", cashbackInternationalRate: 4, cashbackRate: 1.3 },
		100,
		"BRL",
		"2026-01-02",
		{ owner, purchaseCurrency: "USD", rate: async () => 5 },
	);
	expect(international).toMatchObject({ cashbackAmount: 20, cashbackCurrency: "JPY" });
	const national = await guestCashbackSnapshot(
		{ cashbackAccountId: "reward", cashbackInternationalRate: 4, cashbackRate: 1.3 },
		200,
		"BRL",
		"2026-01-02",
		{ owner, purchaseCurrency: "BRL", rate: async () => 5 },
	);
	expect(national).toMatchObject({ cashbackAmount: 13, cashbackCurrency: "JPY" });
	await expect(
		guestCashbackSnapshot({ cashbackAccountId: "reward", cashbackRate: 1 }, 100, "USD", "2026-01-02", {
			owner: "guest:other",
			rate: async () => 150,
		}),
	).rejects.toThrow("Conta de recompensa");
});
