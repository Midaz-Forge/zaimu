import { describe, expect, test } from "bun:test";
import type { CashbackRule } from "./cashback-rules";
import {
	cardRuleValues,
	defaultCardRules,
	type InstitutionCardRules,
	isRuleDefined,
	LEGACY_CARD_CASHBACK_RULE_ID,
	mergeCashbackRules,
	mergeProfileRules,
	normalizeInstitutionCardRules,
	resolveInstitutionCardRules,
	resolveInstitutionInvoiceRules,
	withCardRule,
} from "./institution-card-rules";

const cashback: InstitutionCardRules = {
	cashback: {
		conversionAmount: null,
		conversionPoints: null,
		kind: "POINTS",
		rate: 1.5,
	},
	cashbackYield: { fixedRate: 10, period: "YEARLY" },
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
	test("profile can explicitly turn off the points reward and cashback yield", () => {
		expect(
			resolveInstitutionCardRules(institution, [
				{
					creditCardRules: { ...defaultCardRules, cashbackYield: null },
					id: "base",
					isDefault: true,
				},
			]),
		).toEqual(defaultCardRules);
		expect(
			resolveInstitutionCardRules(institution, [{ creditCardRules: {}, id: "base", isDefault: true }]),
		).toEqual(cashback);
	});
	test("a profile replaces only the rules it states and follows later institution changes", () => {
		const base: InstitutionCardRules = { ...cashback, cardNetwork: "VISA", transitionMode: "NEXT_CYCLE" };
		const profile = { transitionMode: "EXTRA_CYCLE" as const };
		expect(mergeProfileRules(base, profile)).toEqual({ ...base, transitionMode: "EXTRA_CYCLE" });
		expect(mergeProfileRules({ ...base, workingDueDate: false }, profile).workingDueDate).toBe(false);
		expect(mergeProfileRules(base, { cardNetwork: null }).cardNetwork).toBeUndefined();
	});
	test("profile cashback rules add to the institution's list and same-id rules override in place", () => {
		const baseRule = (id: string): CashbackRule => ({
			cumulative: false,
			destinationType: "CASH",
			estimatedDays: null,
			id,
			name: id,
			paymentScope: "ANY",
			rate: 1,
			stores: [],
		});
		const platinum = baseRule("platinum");
		const black = baseRule("black");
		const institutionRules: InstitutionCardRules = {
			...defaultCardRules,
			cashbackRules: [platinum, black],
		};
		const added = { ...baseRule("mais"), cumulative: true, rate: 0.3 };
		expect(mergeProfileRules(institutionRules, { cashbackRules: [added] }).cashbackRules).toEqual([
			platinum,
			black,
			added,
		]);
		const override = { ...platinum, rate: 0.8 };
		expect(mergeProfileRules(institutionRules, { cashbackRules: [override] }).cashbackRules).toEqual([
			override,
			black,
		]);
		expect(mergeProfileRules(institutionRules, { cashbackRules: [] }).cashbackRules).toEqual([
			platinum,
			black,
		]);
		expect(mergeCashbackRules([platinum, black], [{ ...baseRule("platinum"), rate: 2 }])).toEqual([
			{ ...baseRule("platinum"), rate: 2 },
			black,
		]);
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
			cashbackYield: null,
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
	test("points carry their rate and card yields are not stored on the reward", () => {
		expect(cardRuleValues(cashback)).toEqual({
			cashbackRate: 1.5,
			cashbackYieldPeriod: null,
			cashbackYieldReferencePercentage: null,
			cashbackYieldReferenceRate: null,
			workingDueDate: true,
		});
	});
	test("a legacy card cashback becomes the default rule with the global yield", () => {
		const legacy = {
			cashback: {
				conversionAmount: null,
				conversionPoints: null,
				internationalRate: 4,
				kind: "CASHBACK",
				rate: 1.3,
				yieldFixedRate: 5,
				yieldPeriod: "MONTHLY",
			},
			workingDueDate: true,
		} as unknown as InstitutionCardRules;
		const normalized = normalizeInstitutionCardRules(legacy);
		expect(normalized.cashback).toBeNull();
		expect(normalized.cashbackYield).toEqual({ fixedRate: 5, period: "MONTHLY" });
		expect(normalized.cashbackRules).toEqual([
			{
				assetCode: null,
				cumulative: false,
				destinationType: "REWARDS",
				estimatedDays: null,
				id: LEGACY_CARD_CASHBACK_RULE_ID,
				internationalRate: 4,
				name: "Cashback padrão",
				paymentScope: "INSTITUTION_CARD",
				rate: 1.3,
				restrictedStore: null,
				stores: [],
			},
		]);
		const referenceYield = {
			cashback: {
				conversionAmount: null,
				conversionPoints: null,
				kind: "CASHBACK",
				rate: 1.3,
				yieldPeriod: "YEARLY",
				yieldReferencePercentage: 50,
				yieldReferenceRate: 10,
			},
			workingDueDate: false,
		} as unknown as InstitutionCardRules;
		expect(normalizeInstitutionCardRules(referenceYield).cashbackYield).toEqual({
			fixedRate: 5,
			period: "YEARLY",
		});
	});
});
