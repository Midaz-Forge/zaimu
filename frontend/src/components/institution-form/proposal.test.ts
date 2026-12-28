import { describe, expect, test } from "bun:test";
import { defaultCardRules, withCardRule } from "@zaimu/finance/institution-card-rules";
import { describeInstitutionCardRules } from "./card-rules-summary";
import { definedRuleLabels } from "./defined-rules";
import { buildProposalBody, initialFormState, profileNameProblem, renameProfile } from "./proposal";
import type { PolicyDraft } from "./types";

const institution = { id: "bank", name: "Banco" };
const profiles = [
	{ creditCardRules: null, id: "standard", isDefault: true, name: "Padrão" },
	{ creditCardRules: null, id: "plus", isDefault: false, name: "Mais" },
];
const draft = (key: string, target: Pick<PolicyDraft, "profileId" | "profileName">) =>
	({ key, policy: {}, ...target }) as PolicyDraft;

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
