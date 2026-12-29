import { expect, test } from "bun:test";
import { assetOfListedToken } from "./token-list";

const catalog = new Map([["USDC", [{ code: "USDC", name: "USDC" }]]]);

test("symbol and name must both agree with the catalog", () => {
	expect(assetOfListedToken({ name: "usdc", symbol: "usdc" }, catalog)).toBe("USDC");
	expect(assetOfListedToken({ name: "Bridged USDC", symbol: "usdc" }, catalog)).toBeNull();
	expect(assetOfListedToken({ name: "Other", symbol: "$bad!" }, catalog)).toBeNull();
});
