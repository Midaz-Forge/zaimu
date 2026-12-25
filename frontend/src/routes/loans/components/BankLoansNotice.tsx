import { Link } from "@tanstack/react-router";
import { LuLandmark } from "react-icons/lu";
import { Button } from "@/components/ui/Button";
import { Callout } from "@/components/ui/Callout";
import { useBankLoans } from "@/hooks/use-bank-sync";

/** Bank contracts and payments that wait for the user; answered on the bank sync screen. */
export function BankLoansNotice() {
	const loans = useBankLoans().data ?? [];
	const waiting = loans.filter(loan => loan.state === "PENDING" || loan.payments.length > 0).length;
	if (!waiting) return null;
	return (
		// Callout drops its own margins: the wrapper takes the page spacing.
		<div>
			<Callout role="status" tone="warning">
				<LuLandmark />
				<span className="min-w-0 flex-1">
					{waiting === 1
						? "1 contrato do seu banco precisa de você."
						: `${waiting} contratos dos seus bancos precisam de você.`}
				</span>
				<Button asChild size="sm" variant="outline">
					<Link to="/settings/bank-sync">Resolver</Link>
				</Button>
			</Callout>
		</div>
	);
}
