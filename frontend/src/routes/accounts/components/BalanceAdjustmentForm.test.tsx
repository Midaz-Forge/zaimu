import { expect, mock, test } from "bun:test";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { TooltipProvider } from "@/components/ui/Tooltip";
import type { FinancialAccount } from "@/lib/api";
import type { BalanceAdjustment } from "@/lib/balance-adjustment";

// The real dialog renders through a portal, which server rendering skips.
const container = ({ children }: { children?: ReactNode }) => <>{children}</>;
mock.module("@/components/ui/Dialog", () => ({
	Dialog: container,
	DialogBody: container,
	DialogContent: container,
	DialogDescription: container,
	DialogFooter: container,
	DialogHeader: container,
	DialogTitle: container,
}));
// Server rendering reads the stores' initial snapshots, so the cache identity is fixed directly.
const queryCache = await import("@/lib/query-cache");
const identity = "guest:test" as const;
mock.module("@/lib/query-cache", () => ({ ...queryCache, useCacheIdentity: () => identity }));
const { queryKeys } = queryCache;
const { BalanceAdjustmentForm } = await import("./BalanceAdjustmentForm");

const account = {
	assets: [
		{ assetCode: "ETH", balance: "1", networkId: "ethereum" },
		{ assetCode: "SOL", balance: "2", networkId: "solana" },
	],
	id: "meta-mask",
	isHidden: false,
	name: "Cripto MetaMask",
	type: "CRYPTO",
} as unknown as FinancialAccount;

const network = (id: string, knownAssetCodes: string[]) => ({
	allowedAssetCodes: [],
	allowedDestinationIds: [],
	chainId: null,
	coingeckoId: null,
	defaultAssetCodes: knownAssetCodes,
	iconUrl: null,
	id,
	knownAssetCodes,
	name: id,
	nativeAssetCode: null,
	normalizedName: id,
	status: "APPROVED",
	userId: null,
	version: 1,
});

const adjustment: BalanceAdjustment = {
	assetCode: "ETH",
	balance: "0.5",
	calculatedBalance: "0.5",
	date: "2026-01-12",
	financialAccountId: account.id,
	id: "adjustment-1",
	networkId: "ethereum",
} as BalanceAdjustment;

function renderEdit(edit: BalanceAdjustment) {
	const client = new QueryClient();
	client.setQueryData([...queryKeys.accounts.list(identity), "including-hidden"], [account]);
	client.setQueryData(
		["identity", identity, "suggestion-networks"],
		[network("ethereum", ["ETH"]), network("solana", ["SOL"])],
	);
	return renderToStaticMarkup(
		<QueryClientProvider client={client}>
			<TooltipProvider>
				<BalanceAdjustmentForm
					adjustment={edit}
					existingAdjustments={[edit]}
					onClose={() => undefined}
				/>
			</TooltipProvider>
		</QueryClientProvider>,
	);
}

function combobox(html: string, label: string) {
	return html.match(new RegExp(`<button[^>]*aria-label="${label}"[^>]*>`))?.[0];
}

test("editing a balance adjustment keeps its asset and network selectable", () => {
	const html = renderEdit(adjustment);
	for (const label of ["Ativo", "Rede"]) {
		const trigger = combobox(html, label);
		expect(trigger).toBeDefined();
		expect(trigger).not.toMatch(/ disabled=""/);
	}
});
