import type { ChainDuplicate, ChainToken } from "@/hooks/use-chain-sync";

export interface AccountReviews {
	duplicates: ChainDuplicate[];
	ignored: ChainToken[];
	tokens: ChainToken[];
}

export function reviewsOf(
	data: { duplicates: ChainDuplicate[]; tokens: ChainToken[] },
	accountId: string,
): AccountReviews {
	const tokens = data.tokens.filter(token => token.financialAccountIds.includes(accountId));
	return {
		duplicates: data.duplicates.filter(row => row.financialAccountId === accountId),
		ignored: tokens.filter(token => token.ignored),
		tokens: tokens.filter(token => !token.ignored),
	};
}
