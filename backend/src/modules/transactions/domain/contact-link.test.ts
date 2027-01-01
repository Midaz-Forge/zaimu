import { describe, expect, test } from "bun:test";
import { debtTypeOf, ownSideOf, resolveContactEdit, sideOfAmount, transferPrincipal } from "./contact-link";

const sent = {
	awaitingAccountSide: null,
	counterpartUserId: "friend",
	destinationFinancialAccountId: null,
	linkedByUserId: "me",
	originFinancialAccountId: "mine",
};
/** The same transfer, on the side of the person who has not chosen an account yet. */
const received = {
	awaitingAccountSide: "DESTINATION",
	counterpartUserId: "me",
	destinationFinancialAccountId: null,
	linkedByUserId: "me",
	originFinancialAccountId: null,
};

describe("contact link of an edited transfer", () => {
	test("an edit that touches neither side keeps the link", () => {
		expect(
			resolveContactEdit({ actorId: "me", existing: sent, originAccountId: "mine", type: "TRANSFER" }),
		).toEqual({ action: "KEEP" });
		expect(resolveContactEdit({ actorId: "friend", existing: received, type: "TRANSFER" })).toEqual({
			action: "KEEP",
		});
	});

	test("the other person fills only their own side", () => {
		const edit = (sides: object) =>
			resolveContactEdit({ actorId: "friend", existing: received, type: "TRANSFER", ...sides });
		expect(edit({ destinationAccountId: "theirs" })).toEqual({ action: "KEEP" });
		expect(edit({ originAccountId: "theirs" })).toEqual({ action: "FORBIDDEN" });
		expect(edit({ destinationAccountId: "theirs", requested: "stranger" })).toEqual({
			action: "FORBIDDEN",
		});
		expect(edit({ destinationAccountId: "theirs", requested: null })).toEqual({ action: "FORBIDDEN" });
	});

	test("whoever registered it may swap the direction, change the person or unlink", () => {
		const edit = (input: object) =>
			resolveContactEdit({ actorId: "me", existing: sent, type: "TRANSFER", ...input });
		expect(edit({ destinationAccountId: "mine" })).toEqual({
			action: "LINK",
			personId: "friend",
			side: "DESTINATION",
		});
		expect(edit({ originAccountId: "mine", requested: "other" })).toEqual({
			action: "LINK",
			personId: "other",
			side: "ORIGIN",
		});
		expect(edit({ destinationAccountId: "savings", originAccountId: "mine" })).toEqual({
			action: "UNLINK",
		});
	});

	test("a synced expense becomes a transfer to someone, and other kinds never carry a person", () => {
		const expense = { originFinancialAccountId: "mine" };
		expect(
			resolveContactEdit({
				actorId: "me",
				existing: expense,
				originAccountId: "mine",
				requested: "friend",
				type: "TRANSFER",
			}),
		).toEqual({ action: "LINK", personId: "friend", side: "ORIGIN" });
		expect(
			resolveContactEdit({ actorId: "me", existing: expense, requested: "friend", type: "EXPENSE" }),
		).toEqual({ action: "INVALID" });
		expect(resolveContactEdit({ actorId: "friend", existing: received, type: "INCOME" })).toEqual({
			action: "UNLINK",
		});
		expect(
			resolveContactEdit({
				actorId: "me",
				destinationAccountId: "a",
				existing: expense,
				originAccountId: "b",
				requested: "friend",
				type: "TRANSFER",
			}),
		).toEqual({ action: "INVALID" });
	});

	test("transfers without a person are left alone", () => {
		expect(
			resolveContactEdit({
				actorId: "me",
				destinationAccountId: "a",
				existing: {},
				originAccountId: "b",
				type: "TRANSFER",
			}),
		).toEqual({ action: "NONE" });
	});
});

test("the other person receives the principal, without the sender's fees", () => {
	expect(
		transferPrincipal({ amount: "102", bookingCurrency: "BRL", currency: "BRL", originalAmount: "100" }),
	).toBe("100");
	expect(
		transferPrincipal({ amount: "550", bookingCurrency: "BRL", currency: "USD", originalAmount: "100" }),
	).toBe("550");
});

test("sides follow the account already chosen and the sign of the movement", () => {
	expect(ownSideOf(received)).toBe("DESTINATION");
	expect(ownSideOf(sent)).toBe("ORIGIN");
	expect(sideOfAmount(-10)).toBe("ORIGIN");
	expect(sideOfAmount(10)).toBe("DESTINATION");
});

test("each side of a transfer between people carries a debt like an expense or an income", () => {
	expect(debtTypeOf({ originFinancialAccountId: "mine", type: "TRANSFER" }, true)).toBe("EXPENSE");
	expect(debtTypeOf({ destinationFinancialAccountId: "mine", type: "TRANSFER" }, true)).toBe("INCOME");
	expect(debtTypeOf({ type: "TRANSFER" }, true)).toBe("TRANSFER");
	expect(
		debtTypeOf(
			{ destinationFinancialAccountId: "a", originFinancialAccountId: "b", type: "TRANSFER" },
			false,
		),
	).toBe("TRANSFER");
	expect(debtTypeOf({ destinationFinancialAccountId: "mine", type: "INCOME" }, false)).toBe("INCOME");
});
