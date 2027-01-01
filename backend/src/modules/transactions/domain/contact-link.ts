export type AccountSide = "DESTINATION" | "ORIGIN";

interface LinkedTransfer {
	awaitingAccountSide?: string | null;
	counterpartUserId?: string | null;
	destinationFinancialAccountId?: string | null;
	linkedByUserId?: string | null;
	originFinancialAccountId?: string | null;
}

/** Which side of a transfer with an associated person belongs to the row's owner. */
export function ownSideOf(row: LinkedTransfer): AccountSide {
	if (row.awaitingAccountSide) return row.awaitingAccountSide as AccountSide;
	return row.originFinancialAccountId ? "ORIGIN" : "DESTINATION";
}

export type ContactEdit =
	| { action: "KEEP" | "NONE" | "UNLINK" }
	| { action: "FORBIDDEN" | "INVALID" }
	| { action: "LINK"; personId: string; side: AccountSide };

/**
 * What an edit does to the link with an associated person. `requested` is the person sent by the client
 * (`undefined` keeps the current one). Only whoever registered the transfer may point it at someone or
 * something else; the other person may still turn their own row into another kind of movement.
 */
export function resolveContactEdit(input: {
	actorId: string;
	destinationAccountId?: string | null;
	existing: LinkedTransfer;
	originAccountId?: string | null;
	requested?: string | null;
	type: string;
}): ContactEdit {
	const { destinationAccountId, existing, originAccountId } = input;
	const current = existing.counterpartUserId ?? null;
	if (input.type !== "TRANSFER") {
		if (input.requested) return { action: "INVALID" };
		return { action: current ? "UNLINK" : "NONE" };
	}
	const both = Boolean(originAccountId && destinationAccountId);
	if (both && input.requested) return { action: "INVALID" };
	const personId = both ? null : input.requested === undefined ? current : input.requested;
	if (!personId && !current) return { action: "NONE" };
	const canRelink = !current || existing.linkedByUserId === input.actorId;
	if (!personId) return { action: canRelink ? "UNLINK" : "FORBIDDEN" };
	const chosen: AccountSide | null = originAccountId
		? "ORIGIN"
		: destinationAccountId
			? "DESTINATION"
			: null;
	if (personId === current && (!chosen || chosen === ownSideOf(existing))) return { action: "KEEP" };
	if (!canRelink) return { action: "FORBIDDEN" };
	return chosen ? { action: "LINK", personId, side: chosen } : { action: "INVALID" };
}

/** What the other person sees: the principal, since fees belong to whoever registered them. */
export function transferPrincipal(row: {
	amount: unknown;
	bookingCurrency: string;
	currency?: string | null;
	originalAmount?: unknown;
}) {
	const converted = Boolean(row.currency && row.currency !== row.bookingCurrency);
	return String(converted || row.originalAmount == null ? row.amount : row.originalAmount);
}

/**
 * How a movement counts in the debt ledger. Each side of a transfer between two people is plain money out or in for
 * its owner, so it carries a debt like an expense or an income; a transfer between own accounts never does.
 */
export function debtTypeOf(
	row: {
		destinationFinancialAccountId?: string | null;
		originFinancialAccountId?: string | null;
		type: string;
	},
	betweenPeople: boolean,
) {
	if (row.type !== "TRANSFER") return row.type as "EXPENSE" | "INCOME";
	if (!betweenPeople) return "TRANSFER";
	if (row.originFinancialAccountId) return "EXPENSE";
	return row.destinationFinancialAccountId ? "INCOME" : "TRANSFER";
}

/** Money side of a bank movement: what came in fills a destination, what left fills an origin. */
export const sideOfAmount = (signedAmount: number): AccountSide =>
	signedAmount < 0 ? "ORIGIN" : "DESTINATION";
