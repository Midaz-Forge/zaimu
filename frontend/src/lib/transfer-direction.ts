import { isForeign } from "@/components/sharing/ownership";
import type { Transaction } from "@/lib/api";

/** Name the API puts in place of an account the viewer has no permission to see. */
const HIDDEN_ACCOUNT_NAME = "Conta não compartilhada";

type TransferSides = Pick<
	Transaction,
	| "access"
	| "counterpartAccountType"
	| "counterpartFinancialAccountId"
	| "destinationFinancialAccountId"
	| "destinationName"
	| "originFinancialAccountId"
	| "originName"
	| "ownerId"
	| "type"
>;

/**
 * How a transfer reads for whoever is looking at it: from the statement's account when there is one; otherwise
 * as money in or out when the other account is not visible to the viewer. `undefined` keeps it a transfer.
 */
export function getTransferDirection(
	transaction: TransferSides,
	perspectiveAccountId?: string,
): "EXPENSE" | "INCOME" | undefined {
	if (transaction.type !== "TRANSFER") return undefined;
	const { destinationFinancialAccountId: destination, originFinancialAccountId: origin } = transaction;
	if (perspectiveAccountId) {
		if (destination === perspectiveAccountId) return "INCOME";
		if (origin === perspectiveAccountId) return "EXPENSE";
	}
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
