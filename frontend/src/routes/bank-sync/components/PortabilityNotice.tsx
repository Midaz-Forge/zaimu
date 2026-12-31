import { Link } from "@tanstack/react-router";
import { Callout } from "@/components/ui/Callout";
import type { BankLoan } from "@/lib/api";
import { bankLoanAnchor, portabilityNotice } from "./bank-loan-labels";

const linkStyle = "font-medium underline underline-offset-4 hover:text-primary";

/** Suggests the contract that replaced this one and links to it: the loan in Zaimu or, before importing, its card. */
export function PortabilityNotice({ loan, loans }: { loan: BankLoan; loans: BankLoan[] }) {
	const notice = portabilityNotice(
		loan,
		loans.find(row => row.id === loan.successor?.id),
	);
	if (!notice) return null;
	const { after, before, label, target } = notice;
	return (
		<Callout tone="info">
			<p className="min-w-0 break-words">
				{before}
				{target?.kind === "LOAN" ? (
					<Link className={linkStyle} search={{ loan: target.id } as never} to="/loans">
						{label}
					</Link>
				) : target ? (
					<a
						className={linkStyle}
						href={`#${bankLoanAnchor(target.id)}`}
						onClick={event => {
							// The hash would replace the URL state that keeps the dialog open.
							event.preventDefault();
							const card = document.getElementById(bankLoanAnchor(target.id));
							card?.focus({ preventScroll: true });
							card?.scrollIntoView({ behavior: "smooth", block: "center" });
						}}
					>
						{label}
					</a>
				) : (
					label
				)}
				{after}
			</p>
		</Callout>
	);
}
