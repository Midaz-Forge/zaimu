import { describe, expect, test } from "bun:test";
import { parseCardTiers } from "./card-tiers";

describe("parseCardTiers", () => {
	test("trims, drops blanks and merges names that differ only by case", () => {
		expect(parseCardTiers(" Gold, , platinum ,GOLD,Black ")).toEqual(["Gold", "platinum", "Black"]);
		expect(parseCardTiers("")).toEqual([]);
	});
});
