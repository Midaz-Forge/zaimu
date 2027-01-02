import { describe, expect, test } from "bun:test";
import {
	cardRuleValues,
	defaultCardRules,
	type InstitutionCardRules,
	isRuleDefined,
	mergeProfileRules,
	resolveInstitutionCardRules,
	resolveInstitutionInvoiceRules,
	rewardInternationalRate,
	rewardYieldRate,
	withCardRule,
} from "./institution-card-rules";

const cashback: InstitutionCardRules = {
	cashback: {
		conversionAmount: null,
		conversionPoints: null,
		kind: "CASHBACK",
		rate: 1.5,
		yieldPeriod: "YEARLY",
		yieldReferencePercentage: 100,
		yieldReferenceRate: 10,
	},
	workingDueDate: true,
};
const institution = { creditCardRules: cashback };
describe("institution card benefit inheritance", () => {
	test("unconfigured institutions grant no benefits", () => {
		expect(resolveInstitutionCardRules(null)).toEqual(defaultCardRules);
	});
	test("all cards inherit institution defaults when profile inherits", () => {
		expect(
			resolveInstitutionCardRules(institution, [
				{ creditCardRules: null, id: "base", isDefault: true },
			]),
		).toEqual(cashback);
	});
	test("profile can unlock cashback while base cards have none", () => {
		const profiles = [
			{ creditCardRules: null, id: "base", isDefault: true },
			{ creditCardRules: cashback, id: "premium", isDefault: false },
		];
		const changes = [{ effectiveDate: "2026-10-20", profileId: "premium" }];
		expect(resolveInstitutionCardRules(null, profiles, changes, "2026-10-19")).toEqual(defaultCardRules);
		expect(resolveInstitutionCardRules(null, profiles, changes, "2026-10-20")).toEqual(cashback);
	});
	test("profile can explicitly turn off institutional cashback", () => {
		expect(
			resolveInstitutionCardRules(institution, [
				{ creditCardRules: defaultCardRules, id: "base", isDefault: true },
			]),
		).toEqual(defaultCardRules);
	});
	test("a profile replaces only the rules it states and follows later institution changes", () => {
		const base: InstitutionCardRules = { ...cashback, cardNetwork: "VISA", transitionMode: "NEXT_CYCLE" };
		const profile = { transitionMode: "EXTRA_CYCLE" as const };
		expect(mergeProfileRules(base, profile)).toEqual({ ...base, transitionMode: "EXTRA_CYCLE" });
		expect(mergeProfileRules({ ...base, workingDueDate: false }, profile).workingDueDate).toBe(false);
		expect(mergeProfileRules(base, { cardNetwork: null }).cardNetwork).toBeUndefined();
	});
	test("a rule equal to the default is defined only once confirmed", () => {
		expect(isRuleDefined(defaultCardRules, "cashback")).toBe(false);
		expect(
			isRuleDefined({ creditStatementClosingInclusive: null }, "creditStatementClosingInclusive"),
		).toBe(false);
		expect(
			isRuleDefined({ creditStatementClosingInclusive: false }, "creditStatementClosingInclusive"),
		).toBe(true);
		const known = withCardRule(withCardRule(defaultCardRules, "workingDueDate", false), "cashback", null);
		expect(known).toEqual({ ...defaultCardRules, confirmed: ["cashback", "workingDueDate"] });
		expect(cardRuleValues(known)).toEqual(cardRuleValues(defaultCardRules));
		expect(withCardRule(known, "workingDueDate", true)).toEqual({
			cashback: null,
			confirmed: ["cashback"],
			workingDueDate: true,
		});
		expect(withCardRule(withCardRule(known, "cashback", undefined), "workingDueDate", undefined)).toEqual(
			defaultCardRules,
		);
	});
	test("loan conventions are followed one by one", () => {
		const base: InstitutionCardRules = {
			...defaultCardRules,
			loan: { dayCount: "ACTUAL_30", workingDueDate: false },
		};
		expect(mergeProfileRules(base, { loan: { workingDueDate: true } }).loan).toEqual({
			dayCount: "ACTUAL_30",
			quoteRounding: "PER_INSTALLMENT",
			workingDueDate: true,
		});
		expect(mergeProfileRules(base, { loan: null }).loan).toBeNull();
	});
	test("invoice rules follow the institution's own fields until the profile changes them", () => {
		const bank = {
			creditRefundSameStatementPolicy: "KEEP_INSTALLMENTS" as const,
			creditStatementClosingInclusive: true,
		};
		const resolve = (creditCardRules: Parameters<typeof mergeProfileRules>[1]) =>
			resolveInstitutionInvoiceRules(bank, [{ creditCardRules, id: "base", isDefault: true }]);
		expect(resolve(null)).toEqual({
			installmentRemainderOnFirst: false,
			laterStatementRefundPolicy: null,
			sameStatementRefundPolicy: "KEEP_INSTALLMENTS",
			statementClosingInclusive: true,
		});
		expect(
			resolve({ creditRefundSameStatementPolicy: null, creditStatementClosingInclusive: false }),
		).toMatchObject({ sameStatementRefundPolicy: null, statementClosingInclusive: false });
	});
	test("unsorted history and downgrade use latest applicable date without changing past rules", () => {
		const profiles = [
			{ creditCardRules: null, id: "base", isDefault: true },
			{ creditCardRules: cashback, id: "premium", isDefault: false },
		];
		const history = [
			{ effectiveDate: "2026-11-01", profileId: "base" },
			{ effectiveDate: "2026-10-01", profileId: "premium" },
		];
		expect(resolveInstitutionCardRules(null, profiles, history, "2026-10-31")).toEqual(cashback);
		expect(resolveInstitutionCardRules(null, profiles, history, "2026-11-01")).toEqual(defaultCardRules);
	});
	test("all yield fields derive from the same rule", () => {
		expect(cardRuleValues(cashback)).toEqual({
			cashbackRate: 1.5,
			cashbackYieldPeriod: "YEARLY",
			cashbackYieldReferencePercentage: 100,
			cashbackYieldReferenceRate: 10,
			workingDueDate: true,
		});
	});
	test("fixed yield replaces the legacy reference pair", () => {
		const fixed: InstitutionCardRules = {
			cashback: {
				conversionAmount: null,
				conversionPoints: null,
				kind: "CASHBACK",
				rate: 1.3,
				yieldFixedRate: 5,
				yieldPeriod: "MONTHLY",
			},
			workingDueDate: true,
		};
		expect(rewardYieldRate(fixed.cashback)).toBe(5);
		expect(cardRuleValues(fixed)).toMatchObject({
			cashbackYieldReferencePercentage: 100,
			cashbackYieldReferenceRate: 5,
		});
		expect(
			rewardYieldRate({
				yieldFixedRate: null,
				yieldReferencePercentage: 50,
				yieldReferenceRate: 10,
			}),
		).toBe(5);
	});
	test("international cashback rate applies only to cashback rewards", () => {
		const rates = (reward: InstitutionCardRules["cashback"]) =>
			rewardInternationalRate({ cashback: reward, workingDueDate: false });
		expect(rates({ ...cashback.cashback!, internationalRate: 4 })).toEqual({
			cashbackInternationalRate: 4,
		});
		expect(rates(cashback.cashback)).toEqual({});
		expect(
			rates({
				conversionAmount: null,
				conversionPoints: null,
				internationalRate: 4,
				kind: "POINTS",
				rate: 1,
				yieldPeriod: null,
			}),
		).toEqual({});
	});
});
