import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { TransactionBadges } from "./TransactionBadges";

const chips = (creditorName?: string) =>
	[
		...renderToStaticMarkup(
			<TransactionBadges
				accounts={[]}
				creditorName={creditorName}
				debtPersonName="Duda"
				storeName="Shopee"
			/>,
		).matchAll(/<li[^>]*>([\s\S]*?)<\/li>/g),
	].map(([, html]) => html!.replace(/<[^>]+>/g, "").trim());

test("a purchase financed by the store names it once", () => {
	expect(chips("Shopee")).toEqual(["Crédito da loja Shopee", "Dívida Duda"]);
});

test("another creditor keeps the store in its own chip", () => {
	expect(chips("Banco Exemplo")).toEqual(["Crédito Banco Exemplo", "Loja Shopee", "Dívida Duda"]);
	expect(chips()).toEqual(["Loja Shopee", "Dívida Duda"]);
});
