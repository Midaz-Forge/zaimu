import { expect, test } from "bun:test";
import type { InstitutionCardRules } from "@zaimu/finance/institution-card-rules";
import { assertInstitutionCardRules } from "./institution-card-rules";

const check = (patch: Partial<NonNullable<InstitutionCardRules["cashback"]>>) => () =>
	assertInstitutionCardRules({
		cashback: {
			conversionAmount: null,
			conversionPoints: null,
			kind: "POINTS",
			rate: 1.2,
			yieldPeriod: null,
			yieldReferencePercentage: null,
			yieldReferenceRate: null,
			...patch,
		},
		workingDueDate: false,
	});

test("points state the spent amount and its fiat currency together", () => {
	expect(check({ spendAmount: 1, spendCurrency: "USD" })).not.toThrow();
	expect(check({})).not.toThrow();
	expect(check({ spendAmount: 1 })).toThrow("juntos");
	expect(check({ spendCurrency: "USD" })).toThrow("juntos");
	expect(check({ spendAmount: 1, spendCurrency: "BTC" })).toThrow("fiduciária");
	expect(check({ kind: "CASHBACK", spendAmount: 1, spendCurrency: "USD" })).toThrow("exclusivos");
});

test("points conversion names a fiat reference currency of its own", () => {
	const conversion = {
		conversionAmount: 10,
		conversionCurrency: "USD",
		conversionPoints: 1000,
	};
	expect(check(conversion)).not.toThrow();
	expect(check({ conversionAmount: 10, conversionPoints: 1000 })).not.toThrow();
	expect(check({ conversionCurrency: "USD" })).toThrow("juntos");
	expect(check({ ...conversion, conversionCurrency: "BTC" })).toThrow("fiduciária");
	expect(check({ ...conversion, kind: "CASHBACK" })).toThrow("exclusiva");
});

const checkCashback = (patch: Partial<NonNullable<InstitutionCardRules["cashback"]>>) => () =>
	assertInstitutionCardRules({
		cashback: {
			conversionAmount: null,
			conversionPoints: null,
			kind: "CASHBACK",
			rate: 1.3,
			yieldFixedRate: null,
			yieldPeriod: null,
			...patch,
		},
		workingDueDate: false,
	});

test("cashback states national and international rates and a fixed yield", () => {
	expect(checkCashback({ internationalRate: 4 })).not.toThrow();
	expect(checkCashback({ internationalRate: 0 })).toThrow("internacional");
	expect(checkCashback({ internationalRate: 4, kind: "POINTS" })).toThrow("exclusivo");
	expect(checkCashback({ yieldFixedRate: 5, yieldPeriod: "MONTHLY" })).not.toThrow();
	expect(checkCashback({ yieldPeriod: "MONTHLY" })).toThrow("juntos");
	expect(checkCashback({ yieldFixedRate: 5 })).toThrow("juntos");
	expect(
		checkCashback({ yieldPeriod: "MONTHLY", yieldReferencePercentage: 50, yieldReferenceRate: 10 }),
	).not.toThrow();
});
