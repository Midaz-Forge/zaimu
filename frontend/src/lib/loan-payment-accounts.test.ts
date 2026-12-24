import { expect, test } from "bun:test";
import { loanPaymentAccounts } from "./loan-payment-accounts";

const accounts = [
	{ id: "same", institutionId: "bank", type: "CHECKING" },
	{ id: "other", institutionId: "else", type: "SAVINGS" },
	{ id: "wallet", institutionId: null, type: "CASH" },
	{ id: "points", institutionId: "bank", type: "REWARDS" },
];
const rules = { cashback: null, workingDueDate: false };
const ids = (lender: Parameters<typeof loanPaymentAccounts>[2]) =>
	loanPaymentAccounts(accounts, "bank", lender).map(row => row.id);

test("a lender without the rule accepts every account able to pay", () => {
	expect(ids(null)).toEqual(["same", "other", "wallet"]);
	expect(ids({ creditCardRules: rules })).toEqual(["same", "other", "wallet"]);
});

test("a lender paid only from its own accounts narrows the options, following the default profile", () => {
	const ownOnly = { ...rules, loanPaymentSameInstitution: true };
	expect(ids({ creditCardRules: ownOnly })).toEqual(["same"]);
	expect(
		ids({
			cardRulesProfiles: [{ creditCardRules: ownOnly, id: "default", isDefault: true }],
			creditCardRules: rules,
		}),
	).toEqual(["same"]);
});
