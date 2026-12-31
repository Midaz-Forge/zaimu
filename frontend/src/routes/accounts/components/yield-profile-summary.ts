const number = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 4 });

/** "121% do CDI + 0,5% ao mês". */
export function yieldProfileSummary(profile: {
	yieldFixedRate?: number | null;
	yieldPeriod?: "MONTHLY" | "YEARLY" | null;
	yieldReferencePercentage?: number | null;
	yieldReferenceType?: "CDI" | "IPCA" | "SELIC" | "TR" | null;
}) {
	return [
		profile.yieldReferenceType &&
			`${number.format(profile.yieldReferencePercentage ?? 100)}% ${profile.yieldReferenceType === "CDI" || profile.yieldReferenceType === "IPCA" ? "do" : "da"} ${profile.yieldReferenceType === "SELIC" ? "Selic" : profile.yieldReferenceType}`,
		profile.yieldFixedRate &&
			`${number.format(profile.yieldFixedRate)}% ${profile.yieldPeriod === "YEARLY" ? "ao ano" : "ao mês"}`,
	]
		.filter(Boolean)
		.join(" + ");
}
