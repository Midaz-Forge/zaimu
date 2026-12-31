import "@/index.css";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createRoot } from "react-dom/client";
import { TransactionListItem } from "@/components/transactions";
import { TooltipProvider } from "@/components/ui/Tooltip";
import type { Transaction } from "@/lib/api";
import { useAuthStore } from "@/stores/auth";

useAuthStore.setState({ guestId: "fixture", isGuestMode: true });

const base = {
	bookingCurrency: "AVAX",
	createdAt: "2026-05-25T12:00:00.000Z",
	currency: "AVAX",
	date: "2026-05-25",
	externalIds: ["ext"],
	isSynced: true,
	originAccountType: "CRYPTO",
	originFinancialAccountId: "account",
	originName: "MetaMask",
	perspectiveAccountId: "account",
	source: "FINANCIAL_ACCOUNT",
	sourceName: "MetaMask",
	tags: [],
	updatedAt: "2026-05-25T12:00:00.000Z",
} as unknown as Transaction;

const transactions = [
	{
		...base,
		amount: 0.00005935,
		description: "Recebimento de AVAX de 0x7A3f9C2b4D1e8F60aB23cD4E",
		destinationNetworkId: "avalanche",
		id: "receive",
		originalAmount: 0.00005935,
		time: "18:53",
		type: "INCOME",
	},
	{
		...base,
		amount: 0.000085888,
		description: "Taxa de rede",
		destinationNetworkId: "avalanche",
		id: "fee",
		originalAmount: 0.000085888,
		time: "18:53",
		type: "EXPENSE",
	},
	{
		...base,
		amount: 0.011390058,
		bookingCurrency: "ETH",
		currency: "ETH",
		description: "Envio de ETH para 0x8F2b1C4aD90e7B356cA0",
		destinationNetworkId: "ethereum",
		fees: [
			{
				amount: 0.00050057954562,
				assetCode: "ETH",
				name: "Taxa de rede",
				networkId: "ethereum",
				type: "FIXED",
			},
		],
		id: "send-1",
		originalAmount: 0.011390058,
		time: "15:20",
		type: "EXPENSE",
	},
	{
		...base,
		amount: 0.011390058,
		bookingCurrency: "ETH",
		currency: "ETH",
		description: "Envio de ETH para 0x8F2b1C4aD90e7B356cA0",
		destinationNetworkId: "ethereum",
		fees: [
			{
				amount: 0.000048527150427,
				assetCode: "ETH",
				name: "Taxa de rede",
				networkId: "ethereum",
				type: "FIXED",
			},
		],
		id: "send-2",
		originalAmount: 0.011390058,
		time: "15:12",
		type: "EXPENSE",
	},
	{
		...base,
		amount: 0.016841,
		bookingCurrency: "ETH",
		currency: "ETH",
		description: "Recebimento de ETH de 0x4E9a6B1cD28f0A73eC5D",
		destinationNetworkId: "ethereum",
		id: "receive-eth",
		originalAmount: 0.016841,
		time: "15:11",
		type: "INCOME",
	},
	{
		...base,
		amount: 39.73,
		bookingCurrency: "BRL",
		currency: "USD",
		description: "Stary Pte. Ltd.",
		exchangeRate: 5.445,
		fees: [{ amount: 1.34, name: "IOF", type: "FIXED" }],
		id: "foreign-purchase",
		originAccountType: "CREDIT_CARD",
		originalAmount: 7.05,
		originFinancialAccountId: "card",
		originName: "Cartão Amor",
		source: "CREDIT_CARD",
		sourceName: "Cartão Amor",
		time: "17:36",
		type: "EXPENSE",
	},
] as Transaction[];

const queryClient = new QueryClient({
	defaultOptions: { queries: { retry: false, staleTime: Number.POSITIVE_INFINITY } },
});
queryClient.setQueryData(
	["identity", "guest:fixture", "suggestion-networks"],
	[
		{ id: "avalanche", name: "Avalanche" },
		{ id: "ethereum", name: "Ethereum" },
	],
);

function StatementRowLayoutFixture() {
	return (
		<main className="min-h-dvh bg-[#0b0b12]">
			<div className="mx-auto w-full max-w-[576px] rounded-[28px] border border-white/9 bg-[#111119] p-6">
				<div className="flex flex-col gap-3.5">
					{[
						transactions[2],
						transactions[3],
						transactions[0],
						transactions[1],
						transactions[4],
						transactions[5],
					].map(transaction => (
						<TransactionListItem
							actionItems={undefined}
							forceCompactActions
							key={transaction.id}
							layout="statement"
							onDelete={() => {}}
							onEdit={() => {}}
							perspectiveAccountId="account"
							showOwner={false}
							transaction={transaction}
						/>
					))}
				</div>
			</div>
		</main>
	);
}

createRoot(document.getElementById("root")!).render(
	<QueryClientProvider client={queryClient}>
		<TooltipProvider>
			<StatementRowLayoutFixture />
		</TooltipProvider>
	</QueryClientProvider>,
);
