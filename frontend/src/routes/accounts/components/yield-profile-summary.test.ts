import { expect, test } from "bun:test";
import { yieldProfileSummary } from "./yield-profile-summary";

const empty = {
	yieldFixedRate: null,
	yieldPeriod: null,
	yieldReferencePercentage: null,
	yieldReferenceType: null,
};
test("summarizes reference and fixed rates", () => {
	expect(yieldProfileSummary({ ...empty, yieldReferencePercentage: 121, yieldReferenceType: "CDI" })).toBe(
		"121% do CDI",
	);
	expect(
		yieldProfileSummary({
			yieldFixedRate: 0.5,
			yieldPeriod: "MONTHLY",
			yieldReferencePercentage: 100,
			yieldReferenceType: "SELIC",
		}),
	).toBe("100% da Selic + 0,5% ao mês");
	expect(yieldProfileSummary({ ...empty, yieldFixedRate: 12, yieldPeriod: "YEARLY" })).toBe("12% ao ano");
});
