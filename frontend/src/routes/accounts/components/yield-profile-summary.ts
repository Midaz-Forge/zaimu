import type { YieldProfile } from "./YieldProfileDialog";

const number = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 4 });

/** "121% do CDI + 0,5% ao mês". */
export function yieldProfileSummary(
	profile: Pick<
		YieldProfile,
		"yieldFixedRate" | "yieldPeriod" | "yieldReferencePercentage" | "yieldReferenceType"
	>,
) {
	return [
		profile.yieldReferenceType &&
			`${number.format(profile.yieldReferencePercentage ?? 100)}% ${profile.yieldReferenceType === "CDI" || profile.yieldReferenceType === "IPCA" ? "do" : "da"} ${profile.yieldReferenceType === "SELIC" ? "Selic" : profile.yieldReferenceType}`,
		profile.yieldFixedRate &&
			`${number.format(profile.yieldFixedRate)}% ${profile.yieldPeriod === "YEARLY" ? "ao ano" : "ao mês"}`,
	]
		.filter(Boolean)
		.join(" + ");
}
