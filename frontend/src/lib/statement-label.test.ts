import { expect, test } from "bun:test";
import { statementLabel } from "./statement-label";

test("only duplicate months on the same card add the due day", () => {
	const first = { creditCardId: "card", dueDate: "2024-10-08", id: "first" };
	const second = { creditCardId: "card", dueDate: "2024-10-24", id: "second" };
	expect(statementLabel(first, [first])).not.toContain("dia");
	expect(statementLabel(first, [first, second])).toContain("(dia 8)");
	expect(statementLabel(second, [first, second])).toContain("(dia 24)");
	expect(statementLabel(first, [first, { ...second, creditCardId: "other" }])).not.toContain("dia");
});
