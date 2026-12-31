import { expect, test } from "bun:test";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";
import type { FinancialAccount } from "@/lib/api";
import { InstitutionGroupCard } from "./InstitutionGroupCard";
import type { InstitutionGroupSummary } from "./types";

const account = {
	assets: [],
	balance: 100,
	currency: "BRL",
	id: "account-1",
	type: "CHECKING",
} as unknown as FinancialAccount;

const singleAccountGroup: InstitutionGroupSummary = {
	accounts: [account],
	balances: [{ amount: 100, currency: "BRL" }],
	institution: null,
	sharedOwner: null,
	title: "Sem instituição",
};

test("a single-account institution card uses the accounts dialog label", () => {
	const html = renderToStaticMarkup(
		<QueryClientProvider client={new QueryClient()}>
			<InstitutionGroupCard
				actions={null}
				create={null}
				group={singleAccountGroup}
				onOpen={() => undefined}
			/>
		</QueryClientProvider>,
	);
	expect(html).toContain(">Ver contas</button>");
	expect(html).not.toContain(">Ver conta</button>");
});
