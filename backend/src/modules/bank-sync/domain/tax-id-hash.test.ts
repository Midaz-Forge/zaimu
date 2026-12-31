import { describe, expect, test } from "bun:test";
import { hashTaxId, normalizeTaxId } from "./tax-id-hash";

describe("hashTaxId", () => {
	test("the same document gives the same value whatever its punctuation, and another key gives another", () => {
		const hash = hashTaxId("529.982.247-25", "key");
		expect(hash).toMatch(/^[\da-f]{64}$/);
		expect(hashTaxId("52998224725", "key")).toBe(hash);
		expect(hashTaxId("52998224725", "other")).not.toBe(hash);
		expect(hashTaxId("11144477735", "key")).not.toBe(hash);
	});
	test("alphanumeric company documents are accepted", () => {
		expect(normalizeTaxId("12.abc.345/01de-35")).toBe("12ABC34501DE35");
	});
	test("masked or partial documents and a missing key never produce a value", () => {
		expect(hashTaxId("***.982.247-**", "key")).toBeNull();
		expect(hashTaxId("982247", "key")).toBeNull();
		expect(hashTaxId(null, "key")).toBeNull();
		expect(hashTaxId("52998224725", "")).toBeNull();
	});
});
