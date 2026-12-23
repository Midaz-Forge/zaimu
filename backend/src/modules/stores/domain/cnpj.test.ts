import { describe, expect, test } from "bun:test";
import { cnpjRoot, normalizeCnpj } from "./cnpj";

describe("normalizeCnpj", () => {
	test("accepts masked, plain and alphanumeric numbers", () => {
		expect(normalizeCnpj("11.222.333/0001-81")).toBe("11222333000181");
		expect(normalizeCnpj("11222333000181")).toBe("11222333000181");
		expect(normalizeCnpj("12.abc.345/01de-35")).toBe("12ABC34501DE35");
	});

	test("rejects wrong digits, CPFs, masked people and blanks", () => {
		for (const value of [
			"11222333000182",
			"00000000000000",
			"529.982.247-25",
			"***.982.247-**",
			"",
			null,
			undefined,
		])
			expect(normalizeCnpj(value)).toBeNull();
	});

	test("branches share the root", () => {
		expect(cnpjRoot("11222333000181")).toBe(cnpjRoot("11222333000262"));
	});
});
