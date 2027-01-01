import type { Transaction } from "@/lib/api";
import type { Contact } from "@/lib/api/data-shares";

const prefix = "contact:";

/** Search terms of a contact picker: the person stays findable by account name and email even under a nickname. */
export const contactSearchKeywords = (contact: Pick<Contact, "accountName" | "email">) => [
	contact.accountName,
	contact.email,
];

/** Account pickers offer associated people next to accounts; their values never collide with account ids. */
export const contactSideValue = (personId: string) => `${prefix}${personId}`;

export const contactIdOf = (value: string | null | undefined) =>
	value?.startsWith(prefix) ? value.slice(prefix.length) : undefined;

/** The account of a picker value; empty when it is a person. */
export const accountIdOf = (value: string) => (contactIdOf(value) ? "" : value);

type Side = "destination" | "origin";
type LinkedTransfer = Pick<
	Transaction,
	"awaitingAccountSide" | "destinationFinancialAccountId" | "originFinancialAccountId"
>;

/** Side of a one-sided transfer that belongs to the row's owner, also while they have not chosen an account. */
export function ownTransferSide(transaction: LinkedTransfer): Side {
	if (transaction.originFinancialAccountId) return "origin";
	if (transaction.destinationFinancialAccountId) return "destination";
	return transaction.awaitingAccountSide === "ORIGIN" ? "origin" : "destination";
}

/**
 * Accounts and person sent to the API from two picker values. `contactUserId` is `undefined` when the person on the
 * other side did not change, and `null` when an existing link is dropped.
 */
export function splitTransferSides(
	sides: { destination: string; origin: string },
	current?: { personId?: string | null; stillLinked: boolean },
) {
	const chosen = contactIdOf(sides.origin) ?? contactIdOf(sides.destination);
	return {
		contactUserId: chosen ?? (current?.personId && !current.stillLinked ? null : undefined),
		destinationFinancialAccountId: accountIdOf(sides.destination),
		originFinancialAccountId: accountIdOf(sides.origin),
	};
}
