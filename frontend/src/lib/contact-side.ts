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
 * Direction of a transfer between two people as seen by the row's owner, or `null` for a transfer between own accounts
 * or one without an own account yet. Only these transfers may carry a debt.
 */
export function transferWithPerson(input: {
	destination: string;
	destinationOwner: string;
	/** Side kept by the other person on an already linked row. */
	linkedSide?: Side | null;
	origin: string;
	originOwner: string;
	/** Owner of the edited row; a new transfer between two people's accounts belongs to the sender. */
	rowOwner?: string;
}): "received" | "sent" | null {
	const { destination, destinationOwner, linkedSide, origin, originOwner, rowOwner } = input;
	const received = () => (accountIdOf(destination) ? "received" : null);
	const sent = () => (accountIdOf(origin) ? "sent" : null);
	if (contactIdOf(origin) || linkedSide === "origin") return received();
	if (contactIdOf(destination) || linkedSide === "destination") return sent();
	if (!origin || !destination || originOwner === destinationOwner) return null;
	return destinationOwner === rowOwner ? received() : sent();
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
