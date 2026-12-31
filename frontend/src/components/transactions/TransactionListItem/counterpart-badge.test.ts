import { describe, expect, test } from "bun:test";
import { getCounterpartBadge } from "./counterpart-badge";

const transfer = {
	counterpartFinancialAccountId: "account",
	counterpartOwnerImage: "https://example.test/ana.png",
	counterpartOwnerName: "Ana",
};
const visible = {
	...transfer,
	counterpartAccountName: "Nubank",
	counterpartAccountType: "CHECKING" as const,
};

describe("getCounterpartBadge", () => {
	test("names the account the viewer has access to", () => {
		expect(getCounterpartBadge(visible, new Map(), "Outra pessoa")).toEqual({
			id: "account",
			name: "Nubank",
			type: "CHECKING",
		});
	});

	test("prefers the viewer's nickname for the account", () => {
		expect(getCounterpartBadge(visible, new Map([["account", "Conta da Ana"]]), "")?.name).toBe(
			"Conta da Ana",
		);
	});

	test("names only the person without access, even if a nickname remains", () => {
		expect(getCounterpartBadge(transfer, new Map([["account", "Conta da Ana"]]), "")).toEqual({
			id: "account",
			name: "Ana",
			person: { image: "https://example.test/ana.png", name: "Ana" },
		});
	});

	test("names an associated person, whose account is never known", () => {
		expect(
			getCounterpartBadge({ counterpartOwnerName: "Ana", counterpartUserId: "ana" }, new Map(), ""),
		).toEqual({ id: "ana", name: "Ana", person: { image: undefined, name: "Ana" } });
	});

	test("has no badge without another side", () => {
		expect(getCounterpartBadge({}, new Map(), "Outra pessoa")).toBeUndefined();
	});
});
