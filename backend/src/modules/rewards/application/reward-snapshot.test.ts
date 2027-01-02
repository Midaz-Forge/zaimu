import { expect, test } from "bun:test";
import { buildRewardSnapshot, rewardPrincipal } from "./reward-snapshot";

test("points follow the spending currency on the purchase date, not the card's currency", async () => {
	const calls: unknown[][] = [];
	const snapshot = await buildRewardSnapshot(
		{
			cashbackAccountId: "points",
			cashbackRate: 1.2,
			cashbackSpendAmount: 1,
			cashbackSpendCurrency: "USD",
		},
		"BRL",
		500,
		"BRL",
		"2026-12-30",
		async (...args) => {
			calls.push(args);
			return "120.00";
		},
	);
	expect(calls).toEqual([["600.000000000000000000", "BRL", "USD", "2026-12-30", {}, "BRL"]]);
	expect(snapshot).toMatchObject({ cashbackAmount: "120.00", cashbackCurrency: "BRL" });
});

test("spending in the rule's currency needs no quote and keeps the points precision", async () => {
	const points = (currency: string, rate: number, per: number, total: number) =>
		buildRewardSnapshot(
			{
				cashbackAccountId: "points",
				cashbackRate: rate,
				cashbackSpendAmount: per,
				cashbackSpendCurrency: currency,
			},
			"BRL",
			total,
			currency,
			"2026-12-30",
		);
	expect(await points("USD", 1.2, 1, 10.5)).toMatchObject({ cashbackAmount: "12.60" });
	expect(await points("BRL", 1, 3, 100)).toMatchObject({ cashbackAmount: "33.33" });
	expect(await points("JPY", 1, 100, 1250)).toMatchObject({ cashbackAmount: "12.50" });
});

test("older rules keep earning at each 100 of the account's currency", async () => {
	expect(rewardPrincipal(10.99, 1)).toBe("0.1099");
	expect(
		await buildRewardSnapshot(
			{ cashbackAccountId: "points", cashbackRate: 1 },
			"BRL",
			250,
			"BRL",
			"2026-12-30",
		),
	).toMatchObject({ cashbackAmount: "2.50" });
});
