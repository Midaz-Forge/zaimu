import { expect, test } from "bun:test";
import type { CashbackRule } from "@zaimu/finance/cashback-rules";
import { defaultCardRules, type InstitutionCardRules } from "@zaimu/finance/institution-card-rules";
import { assertInstitutionCardRules } from "./institution-card-rules";

const check = (patch: Partial<NonNullable<InstitutionCardRules["cashback"]>>) => () =>
	assertInstitutionCardRules({
		cashback: {
			conversionAmount: null,
			conversionPoints: null,
			kind: "POINTS",
			rate: 1.2,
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
});

const rule = (patch: Partial<CashbackRule>): InstitutionCardRules => ({
	...defaultCardRules,
	cashbackRules: [
		{
			cumulative: false,
			destinationType: "REWARDS",
			estimatedDays: null,
			id: "rule",
			name: "Padrão",
			paymentScope: "INSTITUTION_CARD",
			rate: 1.3,
			stores: [],
			...patch,
		},
	],
});

test("cashback rules state national and international rates", () => {
	expect(() => assertInstitutionCardRules(rule({ internationalRate: 4 }))).not.toThrow();
	expect(() => assertInstitutionCardRules(rule({ internationalRate: 0 }))).toThrow("internacional");
	expect(() => assertInstitutionCardRules(rule({ internationalRate: 101 }))).toThrow("internacional");
});

test("cashback yield is a positive fixed rate per period", () => {
	expect(() =>
		assertInstitutionCardRules({
			...defaultCardRules,
			cashbackYield: { fixedRate: 5, period: "MONTHLY" },
		}),
	).not.toThrow();
	expect(() =>
		assertInstitutionCardRules({
			...defaultCardRules,
			cashbackYield: { fixedRate: 0, period: "MONTHLY" },
		}),
	).toThrow("maiores que zero");
});
