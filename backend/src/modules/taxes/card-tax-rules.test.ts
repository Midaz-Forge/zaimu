import { expect, test } from "bun:test";
import { cardTaxFeeName } from "./card-tax-rules";

const rule = {
	descriptionPattern: "\\biof\\b",
	descriptionPosition: "CONTAINS" as const,
	exclusionPattern: "\\b(parcel|rotativ)\\w*",
	exclusionPosition: "CONTAINS" as const,
	feeName: "IOF",
	isActive: true,
};

test("an untouched fee name follows the matching active card tax rule", () => {
	expect(cardTaxFeeName("IOF de compra internacional", undefined, rule)).toBe("IOF");
	expect(cardTaxFeeName("IOF de compra internacional", "IOF de compra internacional", rule)).toBe("IOF");
	expect(cardTaxFeeName("IOF de compra internacional", "  IOF de compra internacional  ", rule)).toBe(
		"IOF",
	);
});

test("a custom title chosen by the user is kept", () => {
	expect(cardTaxFeeName("IOF de compra internacional", "IOF internacional", rule)).toBe(
		"IOF internacional",
	);
});

test("without a matching active rule or its fee name, the source description stays", () => {
	expect(cardTaxFeeName("Tarifa de saque", undefined, rule)).toBe("Tarifa de saque");
	expect(cardTaxFeeName("IOF PARCELADO", undefined, rule)).toBe("IOF PARCELADO");
	expect(cardTaxFeeName("IOF de compra internacional", undefined, { ...rule, feeName: null })).toBe(
		"IOF de compra internacional",
	);
	expect(cardTaxFeeName("IOF de compra internacional", undefined, { ...rule, isActive: false })).toBe(
		"IOF de compra internacional",
	);
	expect(cardTaxFeeName("IOF de compra internacional", undefined, null)).toBe(
		"IOF de compra internacional",
	);
});

test("an explicitly empty title stays empty so validation refuses it", () => {
	expect(cardTaxFeeName("IOF de compra internacional", "", rule)).toBe("");
	expect(cardTaxFeeName("IOF de compra internacional", "   ", rule)).toBe("");
});
