import { describe, expect, test } from "bun:test";
import {
	accountIdOf,
	contactIdOf,
	contactSearchKeywords,
	contactSideValue,
	ownTransferSide,
	splitTransferSides,
} from "./contact-side";

describe("transfer sides with associated people", () => {
	test("a person's value is never sent as an account", () => {
		const person = contactSideValue("friend");
		expect(contactIdOf(person)).toBe("friend");
		expect(accountIdOf(person)).toBe("");
		expect(contactIdOf("account")).toBeUndefined();
		expect(splitTransferSides({ destination: person, origin: "mine" })).toEqual({
			contactUserId: "friend",
			destinationFinancialAccountId: "",
			originFinancialAccountId: "mine",
		});
	});

	test("an edit keeps the person while linked and drops them once both sides are accounts", () => {
		const kept = splitTransferSides(
			{ destination: "", origin: "mine" },
			{ personId: "friend", stillLinked: true },
		);
		expect(kept.contactUserId).toBeUndefined();
		const dropped = splitTransferSides(
			{ destination: "savings", origin: "mine" },
			{ personId: "friend", stillLinked: false },
		);
		expect(dropped.contactUserId).toBeNull();
	});

	test("a contact stays searchable by account name while shown under a nickname", () => {
		const contact = { accountName: "Betto Leite", email: "betto@example.test", name: "Painho" };
		const keywords = contactSearchKeywords(contact);
		expect(keywords).toContain("Betto Leite");
		const matches = (term: string) =>
			[contact.name, ...keywords].some(text =>
				text.toLocaleLowerCase("pt-BR").includes(term.toLocaleLowerCase("pt-BR")),
			);
		expect(matches("bett")).toBe(true);
		expect(matches("painho")).toBe(true);
	});

	test("the owner's side is known before an account is chosen", () => {
		expect(ownTransferSide({ awaitingAccountSide: "ORIGIN" })).toBe("origin");
		expect(ownTransferSide({ awaitingAccountSide: "DESTINATION" })).toBe("destination");
		expect(ownTransferSide({ originFinancialAccountId: "mine" })).toBe("origin");
	});
});
