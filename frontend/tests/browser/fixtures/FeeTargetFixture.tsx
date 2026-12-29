import "@/index.css";
import { createRoot } from "react-dom/client";
import { TooltipProvider } from "@/components/ui/Tooltip";
import type { CreditPurchase } from "@/lib/api";
import { AssociateCreditPurchaseFeeDialog } from "@/routes/credit-cards/components/AssociateCreditPurchaseFeeDialog";

const purchase = (id: string, description: string, installmentAmount: number, time: string | null) =>
	({
		bookingCurrency: "BRL",
		description,
		id,
		installmentAmount,
		purchaseDate: "2026-12-20",
		time,
	}) as CreditPurchase;

createRoot(document.getElementById("root")!).render(
	<TooltipProvider>
		<AssociateCreditPurchaseFeeDialog
			onOpenChange={() => {}}
			onSubmit={async () => {}}
			open
			pending={false}
			purchase={purchase("fee", "IOF de compra internacional", 0.51, null)}
			targets={[
				purchase("latest", "Stary Pte. Ltd.", 14.51, "18:30:00"),
				purchase("middle", "Amazon", 38.66, "12:00:00"),
				purchase("earliest", "Stary Pte. Ltd.", 14.51, "09:15:00"),
				purchase("untimed", "Shopee", 31.86, null),
			]}
		/>
	</TooltipProvider>,
);
