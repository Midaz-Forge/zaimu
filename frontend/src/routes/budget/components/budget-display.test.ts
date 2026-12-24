import { expect, test } from "bun:test";
import { budgetMatchLabel } from "./budget-display";

const plan = { matchTitle: null, name: "Contas", source: "CUSTOM", storeName: null, tag: null } as const;

test("shows what a plan matches without the category prefix", () => {
	expect(budgetMatchLabel({ ...plan, source: "STORE", storeName: "Energisa" })).toBe("Energisa");
	expect(budgetMatchLabel({ ...plan, source: "TAG", tag: "Saúde" })).toBe("Saúde");
});

test("shows the matched title only when it differs from the name", () => {
	expect(budgetMatchLabel({ ...plan, matchTitle: "Condomínio" })).toBe("Condomínio");
	expect(budgetMatchLabel({ ...plan, matchTitle: " contas " })).toBe("Título");
	expect(budgetMatchLabel(plan)).toBe("Título");
});
