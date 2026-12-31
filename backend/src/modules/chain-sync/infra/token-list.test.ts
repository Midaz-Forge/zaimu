import { expect, test } from "bun:test";
import { type Platforms, withVerifiedTokens } from "./token-list";

test("contracts verified outside CoinGecko are merged into the platform listing", () => {
	const listed: Platforms = new Map([["henesys", new Map([["0xabc", { name: "Other", symbol: "OTH" }]])]]);
	const merged = withVerifiedTokens(listed);
	expect(merged.get("henesys")?.get("0x07e49ad54fcd23f6e7b911c2068f0148d1827c08")).toEqual({
		name: "NextMeso",
		symbol: "NESO",
	});
	expect(merged.get("henesys")?.get("0xabc")).toEqual({ name: "Other", symbol: "OTH" });
});
