/** Display names of a points account unit; unnamed accounts keep the classic points wording. */
export function rewardsUnit(
	rewardsAccount?: { unitName?: boolean | null | string; unitSymbol?: null | string } | null,
) {
	const name = typeof rewardsAccount?.unitName === "string" ? rewardsAccount.unitName.trim() : "";
	const symbol = typeof rewardsAccount?.unitSymbol === "string" ? rewardsAccount.unitSymbol.trim() : "";
	return {
		/** Label of a balance: "12.500 milhas" for named units, "12.500 pontos" by default. */
		balanceLabel: symbol || "pontos",
		name: name || "pontos",
		named: Boolean(name || symbol),
		symbol: symbol || "pts",
	};
}
