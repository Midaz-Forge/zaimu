import { expect, test } from "bun:test";
import { rewardsUnit } from "./rewards-unit";

test("named points units use their symbol in balances and keep a default otherwise", () => {
	expect(rewardsUnit({ unitName: "Milhas", unitSymbol: "milhas" })).toEqual({
		balanceLabel: "milhas",
		name: "Milhas",
		named: true,
		symbol: "milhas",
	});
	expect(rewardsUnit(null)).toEqual({
		balanceLabel: "pontos",
		name: "pontos",
		named: false,
		symbol: "pts",
	});
	expect(rewardsUnit({ unitName: "  ", unitSymbol: "  " })).toMatchObject({
		named: false,
		symbol: "pts",
	});
});
