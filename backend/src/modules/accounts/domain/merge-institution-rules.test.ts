import { describe, expect, test } from "bun:test";
import { defaultCardRules, type InstitutionCardRules } from "@zaimu/finance/institution-card-rules";
import {
	type InstitutionRuleFields,
	mergeDefaultProfileRules,
	mergeInstitutionRules,
} from "./merge-institution-rules";

const blank = (): InstitutionRuleFields => ({
	accountTypes: null,
	creditCardRules: null,
	creditInstallmentRemainderOnFirst: null,
	creditRefundLaterStatementPolicy: null,
	creditRefundSameStatementPolicy: null,
	creditStatementClosingInclusive: null,
	currency: null,
});

describe("mergeInstitutionRules", () => {
	test("carries known rules from the source and keeps target-only rules", () => {
		const source = {
			...blank(),
			accountTypes: ["CHECKING"],
			creditCardRules: { ...defaultCardRules, workingDueDate: true },
			creditStatementClosingInclusive: true,
			currency: "USD",
		};
		const target = {
			...blank(),
			creditCardRules: { ...defaultCardRules, confirmed: ["cashback" as const] },
			creditInstallmentRemainderOnFirst: true,
		};
		const result = mergeInstitutionRules(source, target);
		expect(result.conflicts).toEqual([]);
		expect(result.unresolved).toEqual([]);
		expect(result.fields).toEqual({
			...blank(),
			accountTypes: ["CHECKING"],
			creditCardRules: {
				...defaultCardRules,
				confirmed: ["cashback"],
				workingDueDate: true,
			},
			creditInstallmentRemainderOnFirst: true,
			creditStatementClosingInclusive: true,
			currency: "USD",
		});
	});

	test("reports conflicts only when both sides set different known values and requires a choice", () => {
		const source = {
			...blank(),
			creditCardRules: {
				...defaultCardRules,
				cashback: {
					conversionAmount: null,
					conversionPoints: null,
					kind: "CASHBACK" as const,
					rate: 1,
					yieldPeriod: null,
					yieldReferencePercentage: null,
					yieldReferenceRate: null,
				},
				workingDueDate: true,
			},
			creditRefundSameStatementPolicy: "KEEP_INSTALLMENTS",
			currency: "USD",
		};
		const target = {
			...blank(),
			creditCardRules: {
				...defaultCardRules,
				cashback: {
					conversionAmount: null,
					conversionPoints: null,
					kind: "POINTS" as const,
					rate: 2,
					yieldPeriod: null,
					yieldReferencePercentage: null,
					yieldReferenceRate: null,
				},
				confirmed: ["workingDueDate" as const],
			},
			creditRefundSameStatementPolicy: "CANCEL_FUTURE_INSTALLMENTS",
			currency: "BRL",
		};
		const preview = mergeInstitutionRules(source, target);
		expect(preview.conflicts.map(conflict => conflict.key)).toEqual([
			"creditCardRules.workingDueDate",
			"creditCardRules.cashback",
			"creditRefundSameStatementPolicy",
			"currency",
		]);
		expect(preview.unresolved).toHaveLength(4);
		const merged = mergeInstitutionRules(source, target, {
			"creditCardRules.cashback": "SOURCE",
			"creditCardRules.workingDueDate": "TARGET",
			creditRefundSameStatementPolicy: "TARGET",
			currency: "SOURCE",
		});
		expect(merged.unresolved).toEqual([]);
		expect(merged.fields.currency).toBe("USD");
		expect(merged.fields.creditRefundSameStatementPolicy).toBe("CANCEL_FUTURE_INSTALLMENTS");
		expect(merged.fields.creditCardRules).toMatchObject({
			cashback: { kind: "CASHBACK", rate: 1 },
			workingDueDate: false,
		});
		expect(merged.fields.creditCardRules?.confirmed).toEqual(["workingDueDate"]);
	});

	test("confirmed default rules merge with known value rules without losing their meaning", () => {
		const source = {
			...blank(),
			creditCardRules: {
				...defaultCardRules,
				confirmed: ["workingDueDate" as const],
			} satisfies InstitutionCardRules,
		};
		const target = { ...blank(), creditCardRules: { ...defaultCardRules } };
		const result = mergeInstitutionRules(source, target);
		expect(result.conflicts).toEqual([]);
		expect(result.fields.creditCardRules).toEqual({
			...defaultCardRules,
			confirmed: ["workingDueDate"],
		});
	});
});

describe("mergeDefaultProfileRules", () => {
	test("adds source-only overrides and reports different set overrides", () => {
		const source = {
			cardNetwork: "VISA" as const,
			creditStatementClosingInclusive: true,
			loan: { dayCount: "ACTUAL_30" as const },
		};
		const target = {
			cardNetwork: "MASTERCARD" as const,
			loan: { dayCount: "MONTHLY" as const },
		};
		const preview = mergeDefaultProfileRules(source, target);
		expect(preview.conflicts.map(conflict => conflict.key)).toEqual([
			"profile.default.cardNetwork",
			"profile.default.loan",
		]);
		expect(preview.rules).toEqual({
			cardNetwork: "MASTERCARD",
			creditStatementClosingInclusive: true,
			loan: { dayCount: "MONTHLY" },
		});
		const merged = mergeDefaultProfileRules(source, target, {
			"profile.default.cardNetwork": "SOURCE",
			"profile.default.loan": "TARGET",
		});
		expect(merged.unresolved).toEqual([]);
		expect(merged.rules).toEqual({
			cardNetwork: "VISA",
			creditStatementClosingInclusive: true,
			loan: { dayCount: "MONTHLY" },
		});
	});

	test("returns null when neither profile overrides anything", () => {
		const result = mergeDefaultProfileRules(null, {});
		expect(result).toEqual({ conflicts: [], rules: null, unresolved: [] });
	});
});
