import { describe, expect, test } from "bun:test";
import { defaultCardRules, withCardRule } from "@zaimu/finance/institution-card-rules";
import {
	cardRewardSummary,
	describeInstitutionCardRules,
	describeProfileRules,
	institutionInvoiceSummary,
	loanRulesSummary,
} from "./card-rules-summary";
import { newReward } from "./CardRewardFields";
import { definedRuleLabels } from "./defined-rules";
import {
	buildProposalBody,
	initialFormState,
	invalidCardRules,
	profileNameProblem,
	renameProfile,
} from "./proposal";
import type { PolicyDraft } from "./types";

const institution = { id: "bank", name: "Banco" };
const profiles = [
	{ creditCardRules: null, id: "standard", isDefault: true, name: "Padrão" },
	{ creditCardRules: null, id: "plus", isDefault: false, name: "Mais" },
];
const draft = (key: string, target: Pick<PolicyDraft, "profileId" | "profileName">) =>
	({ key, policy: {}, ...target }) as PolicyDraft;

test("a points rule states points, amount and currency; older rules stay valid until edited", () => {
	const rules = (patch: object) => ({
		...defaultCardRules,
		cashback: { ...newReward("POINTS"), rate: 1.2, ...patch },
	});
	const dollar = rules({ spendCurrency: "USD" });
	expect(invalidCardRules(dollar)).toBe(false);
	expect(cardRewardSummary(dollar)).toBe("Pontos - 1,2 a cada $1.00");
	expect(invalidCardRules(rules({ spendAmount: 0 }))).toBe(true);
	expect(invalidCardRules(rules({ spendCurrency: undefined }))).toBe(true);
	const older = rules({ spendAmount: undefined, spendCurrency: undefined });
	expect(invalidCardRules(older)).toBe(false);
	expect(cardRewardSummary(older)).toBe("Pontos - 1,2 a cada 100 na moeda do cartão");
});

test("points conversion states its own reference currency; older conversions stay valid until edited", () => {
	const rules = (patch: object) => ({
		...defaultCardRules,
		cashback: {
			...newReward("POINTS"),
			conversionAmount: 10,
			conversionCurrency: "USD",
			conversionPoints: 1000,
			rate: 1.2,
			...patch,
		},
	});
	expect(invalidCardRules(rules({}))).toBe(false);
	expect(invalidCardRules(rules({ conversionCurrency: undefined }))).toBe(true);
	expect(cardRewardSummary(rules({}))).toContain(", 1000 pontos valem $10.00");
	expect(cardRewardSummary(rules({ conversionCurrency: undefined }))).toContain("1000 pontos valem 10");
});

test("cashback states national and international rates and a fixed yield", () => {
	const rules = (reward: object) => ({
		...defaultCardRules,
		cashback: { ...newReward("CASHBACK"), rate: 1.3, ...reward },
	});
	expect(newReward("CASHBACK")).toMatchObject({ rate: 0 });
	expect(invalidCardRules({ ...defaultCardRules, cashback: newReward("CASHBACK") })).toBe(true);
	expect(invalidCardRules(rules({}))).toBe(false);
	expect(cardRewardSummary(rules({}))).toBe("Cashback 1,3%");
	expect(cardRewardSummary(rules({ internationalRate: 4 }))).toBe(
		"Cashback 1,3% nacional, 4% internacional",
	);
	expect(invalidCardRules(rules({ internationalRate: 0 }))).toBe(true);
	const fixed = rules({ yieldFixedRate: 5, yieldPeriod: "MONTHLY" });
	expect(invalidCardRules(fixed)).toBe(false);
	expect(
		describeInstitutionCardRules(fixed).find(line => line.label === "Rendimento da recompensa")?.value,
	).toBe("5% ao mês");
	expect(invalidCardRules(rules({ yieldPeriod: "MONTHLY" }))).toBe(true);
	const legacy = rules({ yieldPeriod: "MONTHLY", yieldReferencePercentage: 50, yieldReferenceRate: 10 });
	expect(invalidCardRules(legacy)).toBe(false);
	expect(
		describeInstitutionCardRules(legacy).find(line => line.label === "Rendimento da recompensa")
			?.value,
	).toBe("5% ao mês");
});

describe("default and defined rules", () => {
	const found = { accountTypes: null, id: "found", name: "CREDI TESTE", status: "RESERVED" };

	test("an institution found by bank sync is confirmed without stating any rule", () => {
		const state = initialFormState(found);
		expect(buildProposalBody(state, found, [])).toEqual({});
		expect(buildProposalBody({ ...state, name: "Credi Teste" }, found, [])).toEqual({
			name: "Credi Teste",
		});
	});

	test("stating a value equal to the default is a change, and so is returning to it", () => {
		const state = initialFormState(institution);
		expect(
			buildProposalBody(
				{ ...state, closingInclusive: false, remainderOnFirst: false },
				institution,
				[],
			),
		).toEqual({ creditInstallmentRemainderOnFirst: false, creditStatementClosingInclusive: false });
		const known = { ...institution, accountTypes: [], creditStatementClosingInclusive: false };
		expect(buildProposalBody(initialFormState(known), known, [])).toEqual({});
		expect(
			buildProposalBody(
				{ ...initialFormState(known), accountTypes: null, closingInclusive: null },
				known,
				[],
			),
		).toEqual({ accountTypes: null, creditStatementClosingInclusive: null });
	});

	test("rules nobody informed show the value of their default", () => {
		expect(loanRulesSummary(defaultCardRules)).toBe("Meses cheios (padrão)");
		expect(loanRulesSummary({ ...defaultCardRules, loanPaymentSameInstitution: true })).toBe(
			"Meses cheios (padrão), pagamento só por contas da própria instituição",
		);
		expect(institutionInvoiceSummary({})).toBeUndefined();
		expect(institutionInvoiceSummary({ creditRefundSameStatementPolicy: "KEEP_INSTALLMENTS" })).toBe(
			"Reembolso na mesma fatura: manter parcelas futuras",
		);
	});

	test("a profile dropping the institution's refund rule reads as the default", () => {
		const value = (rules: Parameters<typeof describeProfileRules>[1]) =>
			describeProfileRules({ creditRefundSameStatementPolicy: "KEEP_INSTALLMENTS" }, rules).find(
				item => item.label === "Reembolso na mesma fatura",
			)?.value;
		expect(value(null)).toBe("Manter parcelas futuras (padrão da instituição)");
		expect(value({ creditRefundSameStatementPolicy: null })).toBe("Cancelar parcelas futuras (padrão)");
	});

	test("only informed rules read as defined", () => {
		const line = (rules: typeof defaultCardRules) =>
			describeInstitutionCardRules(rules).find(item => item.label === "Vencimento em dia útil")?.value;
		const confirmed = withCardRule(defaultCardRules, "workingDueDate", false);
		expect(line(defaultCardRules)).toBe("Não (padrão)");
		expect(line(confirmed)).toBe("Não");
		expect(definedRuleLabels({ ...institution, creditCardRules: defaultCardRules })).toEqual([]);
		expect(
			definedRuleLabels({
				...institution,
				creditCardRules: confirmed,
				creditStatementClosingInclusive: false,
			}),
		).toEqual(["fechamento da fatura", "vencimento em dia útil"]);
	});
});

describe("profile rename", () => {
	test("sends only the fields changed on an existing profile", () => {
		const state = initialFormState(institution);
		const renamed = { ...state, ...renameProfile(state, { id: "plus" }, "Meli+") };
		expect(buildProposalBody(renamed, institution, profiles)).toEqual({
			profiles: [{ id: "plus", name: "Meli+" }],
		});
		const reverted = { ...renamed, ...renameProfile(renamed, { id: "plus" }, "Mais") };
		expect(buildProposalBody(reverted, institution, profiles)).toEqual({});
		const ruled = { ...state, profileRules: { plus: defaultCardRules } };
		expect(buildProposalBody(ruled, institution, profiles)).toEqual({
			profiles: [{ creditCardRules: defaultCardRules, id: "plus" }],
		});
	});

	test("policy drafts follow a renamed new profile", () => {
		const state = {
			...initialFormState(institution),
			newProfiles: [
				{ key: "a", name: "Gold", rules: null },
				{ key: "b", name: "Black", rules: null },
			],
			policies: [
				draft("1", { profileName: "Gold" }),
				draft("2", { profileName: "Black" }),
				draft("3", { profileId: "plus" }),
			],
		};
		const next = renameProfile(state, { key: "a" }, "Platinum");
		expect(next.newProfiles?.map(profile => profile.name)).toEqual(["Platinum", "Black"]);
		expect(next.policies?.map(item => item.profileName)).toEqual(["Platinum", "Black", undefined]);
	});

	test("rejects empty, long and repeated names", () => {
		expect(profileNameProblem("  ", [])).toContain("100 caracteres");
		expect(profileNameProblem("a".repeat(101), [])).toContain("100 caracteres");
		expect(profileNameProblem(" mais ", ["Mais"])).toContain("Já existe");
		expect(profileNameProblem("Meli+", ["Mais"])).toBe("");
	});
});
