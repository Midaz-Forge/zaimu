import { isForeign } from "@/components/sharing/ownership";
import type { Transaction } from "@/lib/api";

/** Name the API puts in place of an account the viewer has no permission to see. */
const HIDDEN_ACCOUNT_NAME = "Conta não compartilhada";

type TransferSides = Pick<
	Transaction,
	| "access"
	| "awaitingAccountSide"
	| "counterpartAccountType"
	| "counterpartFinancialAccountId"
	| "counterpartOwnerId"
	| "destinationFinancialAccountId"
	| "destinationName"
	| "originFinancialAccountId"
	| "originName"
	| "ownerId"
	| "type"
>;

/**
 * How a transfer reads for whoever is looking at it: from the statement's account when there is one; otherwise
 * as money entering or leaving the viewer's own accounts, or the only visible account. `undefined` keeps it a
 * transfer: both accounts belong to one person, or to two other people the viewer can see.
 */
export function getTransferDirection(
	transaction: TransferSides,
	perspectiveAccountId?: string,
	viewerId?: string,
): "EXPENSE" | "INCOME" | undefined {
	if (transaction.type !== "TRANSFER") return undefined;
	const { destinationFinancialAccountId: destination, originFinancialAccountId: origin } = transaction;
	if (perspectiveAccountId) {
		if (destination === perspectiveAccountId) return "INCOME";
		if (origin === perspectiveAccountId) return "EXPENSE";
	}
	// Registered by another person and still without an account: only the side is known.
	if (transaction.awaitingAccountSide)
		return transaction.awaitingAccountSide === "ORIGIN" ? "EXPENSE" : "INCOME";
	// The other person's row of a transfer with the viewer: its missing side is the viewer's account.
	if (viewerId && isForeign(transaction) && transaction.counterpartOwnerId === viewerId)
		return origin ? "INCOME" : "EXPENSE";
	// Another owner's row only arrives in the shared view, which masks the type of accounts the viewer cannot see.
	if (
		transaction.counterpartFinancialAccountId &&
		isForeign(transaction) &&
		transaction.counterpartAccountType
	)
		return undefined;
	const seesOrigin = Boolean(origin) && transaction.originName !== HIDDEN_ACCOUNT_NAME;
	const seesDestination = Boolean(destination) && transaction.destinationName !== HIDDEN_ACCOUNT_NAME;
	if (seesOrigin === seesDestination) return undefined;
	return seesOrigin ? "EXPENSE" : "INCOME";
}
