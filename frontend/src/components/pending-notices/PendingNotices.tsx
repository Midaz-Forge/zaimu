import type { ReactNode } from "react";
import { AccountTransferBanner } from "@/components/account-transfers";
import { PendingContactTransfers } from "@/components/contact-transfers";
import { PendingCreditCardImportsNotice } from "@/components/credit-card-imports";
import { PendingDebtInvitations } from "@/components/debt-invitations";
import { PendingPaymentSuggestions } from "@/components/payment-suggestions";
import { PendingShareInvitations } from "@/components/sharing";
import { PendingTransactionImportsNotice } from "@/components/transaction-imports";

interface PendingNoticesProps {
	/** Rendered before the notices, at the top of the group. */
	children?: ReactNode;
	accountTransfers?: boolean;
	contactTransfers?: boolean;
	onReviewTransactionImport?: (importId: string) => void;
	onReviewCreditCardImport?: (importId: string) => void;
	debtInvitations?: boolean;
	paymentSuggestions?: boolean;
	shareInvitations?: boolean;
}

export function PendingNotices({
	children,
	accountTransfers = false,
	contactTransfers = false,
	onReviewTransactionImport,
	onReviewCreditCardImport,
	debtInvitations = false,
	paymentSuggestions = false,
	shareInvitations = false,
}: PendingNoticesProps) {
	return (
		<>
			{children}
			{accountTransfers && <AccountTransferBanner />}
			{shareInvitations && <PendingShareInvitations />}
			{contactTransfers && <PendingContactTransfers />}
			{onReviewTransactionImport && (
				<PendingTransactionImportsNotice onReview={onReviewTransactionImport} />
			)}
			{onReviewCreditCardImport && (
				<PendingCreditCardImportsNotice onReview={onReviewCreditCardImport} />
			)}
			{debtInvitations && <PendingDebtInvitations />}
			{paymentSuggestions && <PendingPaymentSuggestions />}
		</>
	);
}
