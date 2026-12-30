import { expect, test } from "bun:test";
import {
	catalogMatcher,
	descriptionKey,
	MARKETPLACE_PATTERN,
	marketplaceName,
	mayNamePerson,
} from "./description-key";

test("lines of one establishment share a key, whatever the installment, case or spacing", () => {
	expect(descriptionKey("Mercadolivre*Mercadol 1/4")).toBe("mercadolivre*mercadol");
	expect(descriptionKey("MERCADOLIVRE *Mercadol  4/4 ")).toBe("mercadolivre*mercadol");
	expect(descriptionKey("Padaria São João")).toBe("padaria sao joao");
});
test("a marketplace is the store, not its seller or restaurant", () => {
	expect(marketplaceName(descriptionKey("Ifd*57.377.537 Wirley 1/6"))).toBe("iFood");
	expect(marketplaceName(descriptionKey("IFOOD *RESTAURANTE"))).toBe("iFood");
	expect(marketplaceName(descriptionKey("MERCADOLIVRE*ZYCO"))).toBe("Mercado Livre");
	expect(marketplaceName(descriptionKey("99Food *27.823.136 LUC"))).toBe("99 Food");
	expect(marketplaceName(descriptionKey("Amazonmktplc*Kmsantosc 1/5"))).toBe("Amazon");
	expect(marketplaceName(descriptionKey("AMAZON MARKETPLACE  CC"))).toBe("Amazon");
	// AWS is another store, and Amazon's own sales are named by the bank.
	expect(marketplaceName(descriptionKey("Amazon Aws Servicos Br"))).toBeNull();
	expect(marketplaceName(descriptionKey("Amazon Br *Amazon"))).toBeNull();
	expect(marketplaceName("shopeepay")).toBeNull();
	expect(marketplaceName("mercado bom")).toBeNull();
	expect(new RegExp(MARKETPLACE_PATTERN).test("ifd *restaurante")).toBe(true);
});
test("the catalog matches the longest name, behind a payment processor too", () => {
	const match = catalogMatcher(["Amazon", "Amazon Prime", "Steam", "Oab"]);
	expect(match("amazonmktplc*kmsantosc")).toBe("Amazon");
	expect(match("amazon prime br")).toBe("Amazon Prime");
	expect(match("pag*steam")).toBe("Steam");
	expect(match("oab pb")).toBeNull();
});
test("a sole trader's description may name a person", () => {
	expect(mayNamePerson("ifd*57.377.537 wirley")).toBe(true);
	expect(mayNamePerson("60813529 felipe ma")).toBe(true);
	expect(mayNamePerson("posto 394 pjp")).toBe(false);
});
