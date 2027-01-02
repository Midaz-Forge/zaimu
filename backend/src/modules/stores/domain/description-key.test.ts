import { expect, test } from "bun:test";
import {
	catalogMatcher,
	defaultStorePosition,
	descriptionKey,
	isUsablePattern,
	literalPatternPositions,
	literalStorePosition,
	marketplaceName,
	matchesStorePattern,
	mayNamePerson,
	startsWithStoreName,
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
	expect(marketplaceName(descriptionKey("Dl *Google Webnovel"))).toBe("Google Play");
	expect(marketplaceName(descriptionKey("GOOGLE CHATGPT"))).toBe("Google Play");
	expect(marketplaceName("shopeepay")).toBeNull();
	expect(marketplaceName("mercado bom")).toBeNull();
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
test("a store name covers every description that starts with its whole words", () => {
	expect(
		startsWithStoreName(descriptionKey("PADARIA BOA VISTA .JOAO PESSO BRA"), "Padaria Boa Vista"),
	).toBe(true);
	expect(startsWithStoreName(descriptionKey("Pag*Steam 2/2"), "Steam")).toBe(true);
	expect(startsWithStoreName(descriptionKey("Kfc Sh Pb Shop Mangabe"), "KFC")).toBe(true);
	expect(startsWithStoreName(descriptionKey("Rdsaude Online"), "RD Saude")).toBe(true);
	expect(startsWithStoreName("steamworks", "Steam")).toBe(false);
	expect(startsWithStoreName("padaria trigal", "Padaria Boa Vista")).toBe(false);
	expect(startsWithStoreName("mp*melimais", "Meli+")).toBe(false);
});
test("a pattern ignores case and spacing, and its asterisk is part of the match", () => {
	const covers = (pattern: string, description: string) =>
		startsWithStoreName(descriptionKey(description), pattern);
	for (const pattern of ["Ifd*", "IFD *", "ifd*"])
		for (const description of ["Ifd*Marben Servicos de", "IFD *PIZZARIA", "ifd*57.377.537 wirley 1/6"])
			expect(covers(pattern, description)).toBe(true);
	expect(covers("Ifd*", "Ifd Pizzaria")).toBe(false);
	expect(covers("Ifd", "Ifd Pizzaria")).toBe(true);
	expect(covers("Pag*Steam", "PAG*STEAM 1/2")).toBe(true);
	expect(covers("Pag*Steam", "Pag*Steamworks")).toBe(false);
	expect(covers("Pag*Steam", "Steam")).toBe(false);
});
test("a payment processor alone or a very short beginning is not a pattern", () => {
	expect(["Ifd*", "Pag*Steam"].map(isUsablePattern)).toEqual([true, true]);
	expect(["Pag*", "pag", "mp", "a*", "  "].map(isUsablePattern)).toEqual([
		false,
		false,
		false,
		false,
		false,
	]);
});

test("a store pattern matches anywhere by default and at each chosen position", () => {
	expect(matchesStorePattern("padaria boa vista centro", "boa vista")).toBe(true);
	expect(matchesStorePattern("padaria boa vista centro", "boa vista", "STARTS")).toBe(false);
	expect(matchesStorePattern("padaria boa vista", "boa vista", "ENDS")).toBe(true);
	expect(matchesStorePattern("padaria boa vista centro", "padaria boa vista", "ENDS")).toBe(false);
	expect(matchesStorePattern("padaria boa vista", "Padaria Boa Vista", "EXACT")).toBe(true);
	expect(matchesStorePattern("padaria boa vista centro", "Padaria Boa Vista", "EXACT")).toBe(false);
	// Whole words only at every position, and the payment processor is ignored.
	expect(matchesStorePattern("pag*steam games", "steam", "CONTAINS")).toBe(true);
	expect(matchesStorePattern("steamworks games", "steam", "CONTAINS")).toBe(false);
	expect(matchesStorePattern("games by steam", "steam", "ENDS")).toBe(true);
	// An asterisk stays part of the match, wherever the pattern is.
	expect(matchesStorePattern("x ifd*pizzaria", "ifd*", "CONTAINS")).toBe(true);
	expect(matchesStorePattern("x ifd*", "ifd*", "ENDS")).toBe(true);
	expect(matchesStorePattern("x ifd pizzaria", "ifd*", "CONTAINS")).toBe(false);
});

test("the store's name is used where it literally appears, and the processor prefix counts", () => {
	const position = (description: string, storeName: string) =>
		literalStorePosition(descriptionKey(description), storeName);
	expect(position("Padaria Boa Vista", "Padaria Boa Vista")).toBe("EXACT");
	expect(position("Padaria São João", "Padaria Sao Joao")).toBe("EXACT");
	expect(position("PADARIA BOA VISTA .JOAO PESSO BRA", "Padaria Boa Vista")).toBe("STARTS");
	expect(position("Filial Centro Padaria Boa Vista", "Padaria Boa Vista")).toBe("ENDS");
	expect(position("Loja Padaria Boa Vista Centro", "Padaria Boa Vista")).toBe("CONTAINS");
	// The processor prefix is part of the bank description: "Steam" is at the end of "Pag*Steam".
	expect(position("Pag*Steam", "Steam")).toBe("ENDS");
	expect(position("Pag*Steam 2/2", "Steam")).toBe("ENDS");
	// Not literally there (spacing, spelling or absence) leaves nothing to anchor to.
	expect(position("Casa Tudo", "CasaTudo")).toBeNull();
	expect(position("Mercadolivre*Mercadol", "Mercado Livre")).toBeNull();
	expect(position("Padaria Trigal", "Padaria Boa Vista")).toBeNull();
	expect(position("Diversos", "")).toBeNull();
});
test("the default position covers the most descriptions where the store's name literally appears", () => {
	expect(defaultStorePosition(["Padaria Boa Vista"], "Padaria Boa Vista")).toBe("EXACT");
	expect(defaultStorePosition(["Padaria Boa Vista", "Padaria Boa Vista Centro"], "Padaria Boa Vista")).toBe(
		"STARTS",
	);
	expect(defaultStorePosition(["Cobasi", "Cobasi 123", "Pag*Cobasi"], "Cobasi")).toBe("CONTAINS");
	expect(defaultStorePosition(["Pag*Steam"], "Steam")).toBe("ENDS");
	expect(defaultStorePosition(["Casa Tudo"], "CasaTudo")).toBeNull();
	expect(defaultStorePosition(["Diversos"], "")).toBeNull();
});
test("only the positions that literally match the descriptions are offered", () => {
	expect(literalPatternPositions(["Pag*Steam"], "Steam")).toEqual(["ENDS", "CONTAINS"]);
	expect(literalPatternPositions(["Pag*Steam"], "Pag*Steam")).toEqual([
		"STARTS",
		"ENDS",
		"CONTAINS",
		"EXACT",
	]);
	expect(literalPatternPositions(["Casa Tudo"], "Casa Tudo")).toEqual([
		"STARTS",
		"ENDS",
		"CONTAINS",
		"EXACT",
	]);
	expect(
		literalPatternPositions(["Padaria Boa Vista", "Pag*Padaria Boa Vista"], "Padaria Boa Vista"),
	).toEqual(["STARTS", "ENDS", "CONTAINS", "EXACT"]);
	expect(literalPatternPositions(["Casa Tudo"], "CasaTudo")).toEqual([]);
});
