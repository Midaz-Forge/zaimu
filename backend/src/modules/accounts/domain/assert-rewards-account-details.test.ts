import { describe, expect, test } from "bun:test";
import { assertRewardsAccountDetails } from "./assert-rewards-account-details";

describe("assertRewardsAccountDetails", () => {
	test("preserves native crypto cashback initial balance precision", () => {
		expect(() =>
			assertRewardsAccountDetails({ initialBalance: "0.000000000000000005", kind: "CASHBACK" }),
		).not.toThrow();
		expect(() =>
			assertRewardsAccountDetails({ initialBalance: "-0.000000000000000005", kind: "CASHBACK" }),
		).toThrow();
	});
	test("accepts points without conversion", () => {
		expect(() => assertRewardsAccountDetails({ initialBalance: 1000, kind: "POINTS" })).not.toThrow();
	});

	test("accepts a complete points conversion", () => {
		expect(() =>
			assertRewardsAccountDetails({
				conversionAmount: 10,
				conversionPoints: 1000,
				initialBalance: 0,
				kind: "POINTS",
			}),
		).not.toThrow();
	});

	test("rejects incomplete conversion", () => {
		expect(() =>
			assertRewardsAccountDetails({ conversionPoints: 1000, initialBalance: 0, kind: "POINTS" }),
		).toThrow("Informe os pontos e o valor da conversão juntos");
	});

	test("conversion names its own fiat reference currency, independent from the account's", () => {
		const details = {
			conversionAmount: 10,
			conversionCurrency: "USD",
			conversionPoints: 1000,
			initialBalance: 0,
			kind: "POINTS",
		};
		expect(() => assertRewardsAccountDetails(details, "BRL")).not.toThrow();
		expect(() => assertRewardsAccountDetails({ ...details, conversionCurrency: "BTC" })).toThrow(
			"moeda fiduciária",
		);
		expect(() => assertRewardsAccountDetails({ ...details, conversionCurrency: "real" })).toThrow(
			"moeda fiduciária",
		);
		expect(() =>
			assertRewardsAccountDetails(
				{ ...details, conversionAmount: 1.001, conversionCurrency: "JPY" },
				"KWD",
			),
		).toThrow();
		expect(() =>
			assertRewardsAccountDetails(
				{ ...details, conversionAmount: 1.001, conversionCurrency: "KWD" },
				"JPY",
			),
		).not.toThrow();
	});
});

test("points equivalent uses declared ISO denomination precision", () => {
	const details = { conversionAmount: 1.001, conversionPoints: 1000, initialBalance: 0, kind: "POINTS" };
	expect(() => assertRewardsAccountDetails(details, "KWD")).not.toThrow();
	expect(() => assertRewardsAccountDetails(details, "JPY")).toThrow();
});

test("named unit belongs to points accounts and needs name and symbol together", () => {
	const unit = { initialBalance: 0, kind: "POINTS", unitName: "Milhas", unitSymbol: "milhas" };
	expect(() => assertRewardsAccountDetails(unit)).not.toThrow();
	expect(() => assertRewardsAccountDetails({ ...unit, unitName: "  ", unitSymbol: "  " })).not.toThrow();
	expect(() => assertRewardsAccountDetails({ ...unit, unitSymbol: undefined })).toThrow("juntos");
	expect(() => assertRewardsAccountDetails({ ...unit, kind: "CASHBACK" })).toThrow(
		"somente para contas de pontos",
	);
	expect(() => assertRewardsAccountDetails({ ...unit, unitName: "x".repeat(41) })).toThrow("40 caracteres");
	expect(() => assertRewardsAccountDetails({ ...unit, unitSymbol: "x".repeat(13) })).toThrow(
		"12 caracteres",
	);
});
