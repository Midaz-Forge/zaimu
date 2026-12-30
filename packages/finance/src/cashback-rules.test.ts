import { describe, expect, test } from "bun:test";
import {
	type CashbackPurchase,
	cashbackReversals,
	type CashbackRule,
	cashbackRulesProblem,
	matchCashbackRules,
	remainingCashback,
	replacesCardCashback,
} from "./cashback-rules";

const rule = (patch: Partial<CashbackRule>): CashbackRule => ({
	cumulative: false,
	destinationType: "REWARDS",
	estimatedDays: null,
	id: "rule",
	name: "Regra",
	paymentScope: "ANY",
	rate: 1,
	stores: [],
	tags: [],
	...patch,
});
const purchase = (patch: Partial<CashbackPurchase> = {}): CashbackPurchase => ({
	institutionId: "mp",
	paidWith: "CARD",
	store: "ml",
	tags: [],
	...patch,
});
const ids = (rules: CashbackRule[], input: CashbackPurchase) =>
	matchCashbackRules(rules, "mp", input).map(item => item.id);

describe("matching", () => {
	const rules = [
		rule({ id: "anywhere", rate: 0.5 }),
		rule({ id: "store", rate: 3, stores: ["ml"] }),
		rule({ id: "store-account", paymentScope: "INSTITUTION_ACCOUNT", rate: 5, stores: ["ml"] }),
		rule({ cumulative: true, id: "bonus", paymentScope: "INSTITUTION_CARD", rate: 1 }),
	];

	test("a store rule beats the general one and cumulative rules add to it", () => {
		expect(ids(rules, purchase())).toEqual(["bonus", "store"]);
		expect(ids(rules, purchase({ store: "other" }))).toEqual(["bonus", "anywhere"]);
		expect(ids(rules, purchase({ store: null }))).toEqual(["bonus", "anywhere"]);
	});

	test("each payment scope can carry its own rate", () => {
		expect(ids(rules, purchase({ paidWith: "ACCOUNT" }))).toEqual(["store-account"]);
		expect(ids(rules, purchase({ institutionId: "nubank" }))).toEqual(["store"]);
	});

	test("a tag rule applies only to purchases carrying one of its tags, below a store rule", () => {
		const tagged = [
			rule({ id: "fallback", rate: 1 }),
			rule({ id: "tagged", rate: 4, tags: ["Alimentação", "Mercado"] }),
			rule({ id: "store-tag", rate: 6, stores: ["ml"], tags: ["Mercado"] }),
			rule({ id: "store", rate: 3, stores: ["ml"] }),
		];
		expect(ids(tagged, purchase({ tags: ["Mercado"] }))).toEqual(["store-tag"]);
		expect(ids(tagged, purchase({ store: null, tags: ["alimentação"] }))).toEqual(["tagged"]);
		expect(ids(tagged, purchase({ store: null, tags: ["Viagem"] }))).toEqual(["fallback"]);
		expect(ids(tagged, purchase({ store: null }))).toEqual(["fallback"]);
	});

	test("only a competing rule of the card's own institution replaces its cashback", () => {
		expect(replacesCardCashback(rules[1]!, "mp", purchase())).toBe(true);
		expect(replacesCardCashback(rules[3]!, "mp", purchase())).toBe(false);
		expect(replacesCardCashback(rules[1]!, "mp", purchase({ institutionId: "nubank" }))).toBe(false);
		expect(replacesCardCashback(rules[1]!, "mp", purchase({ paidWith: "ACCOUNT" }))).toBe(false);
	});
});

describe("validation", () => {
	const isCrypto = (code: string) => code === "USDC";
	const problem = (patch: Partial<CashbackRule>) =>
		cashbackRulesProblem({ cashbackRules: [rule(patch)] }, isCrypto);

	test("crypto needs a crypto account with a network, and fiat accepts neither", () => {
		expect(problem({ assetCode: "USDC", destinationType: "CRYPTO", networkId: "eth" })).toBeNull();
		expect(problem({ assetCode: "USDC", destinationType: "CRYPTO" })).toContain("rede");
		expect(problem({ assetCode: "BRL", destinationType: "CRYPTO", networkId: "eth" })).toContain(
			"cripto",
		);
		expect(problem({ assetCode: "USDC" })).toContain("Cripto");
		expect(problem({ assetCode: "BRL", destinationType: "CHECKING" })).toBeNull();
	});

	test("rejects impossible rates, estimates and repeated ids", () => {
		expect(problem({ rate: 0 })).not.toBeNull();
		expect(problem({ rate: 101 })).not.toBeNull();
		expect(problem({ estimatedDays: 0 })).not.toBeNull();
		expect(problem({ estimatedDays: 1.5 })).not.toBeNull();
		expect(problem({ name: " " })).not.toBeNull();
		expect(problem({ tags: [" "] })).toContain("Tag");
		expect(problem({ restrictedStore: " " })).toContain("restrição");
		expect(problem({ restrictedStore: "Amazon" })).toBeNull();
		expect(cashbackRulesProblem({ cashbackRules: [rule({}), rule({})] }, isCrypto)).toContain(
			"duplicadas",
		);
	});
});

describe("refunds", () => {
	test("partial refunds add up to the whole reward", () => {
		expect(cashbackReversals("0.10", "BRL", 300, [100, 100, 100])).toEqual(["0.03", "0.04", "0.03"]);
		expect(remainingCashback("0.10", "BRL", 300, [100])).toBe("0.07");
		expect(remainingCashback("0.10", "BRL", 300, [100, 100, 100])).toBe("0.00");
	});

	test("what exceeds the purchase takes nothing more", () => {
		expect(cashbackReversals("3.00", "BRL", 10000, [12000, 500])).toEqual(["3.00", "0.00"]);
	});
});
