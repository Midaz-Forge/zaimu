import { describe, expect, test } from "bun:test";
import { connectionHolder } from "./holder";

const credentials = {
	business: { digits: 14, label: "CNPJ", mask: "00.000.000/0000-00" },
	personal: { digits: 11, label: "CPF", mask: "000.000.000-00" },
};

describe("connectionHolder", () => {
	test("keeps only the masked end of the personal document", () => {
		expect(connectionHolder({ taxId: "12345678901" }, credentials)).toEqual({
			ending: "789-01",
			label: "CPF",
		});
	});
	test("a business connection belongs to the company, not to its representative", () => {
		expect(
			connectionHolder({ businessTaxId: "11222333000181", taxId: "12345678901" }, credentials),
		).toEqual({ ending: "0001-81", label: "CNPJ" });
	});
	test("never reveals more than half of a document, whatever its mask", () => {
		const holder = (mask: string, digits: number, taxId: string) =>
			connectionHolder({ taxId }, { business: null, personal: { digits, label: "ID", mask } }).ending;
		expect(holder("000000000", 9, "123456789")).toBe("6789");
		expect(holder("0000-0000", 8, "12345678")).toBe("5678");
		expect(holder("000000", 6, "123456")).toBe("456");
	});
});
