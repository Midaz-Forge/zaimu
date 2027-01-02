import { expect, type Page, test } from "@playwright/test";

const section = (page: Page, title: string) =>
	page.locator("section").filter({ has: page.getByRole("heading", { exact: true, name: title }) });

const interceptProfileRequests = (page: Page) =>
	page.route("**/*", async route => {
		const url = new URL(route.request().url());
		if (url.port === "55452" && url.pathname.replace(/\/$/, "") === "/stores")
			return route.fulfill({ json: { hasMore: false, items: [], nextCursor: null } });
		if (url.port === "55452" && url.pathname.replace(/\/$/, "") === "/tags")
			return route.fulfill({ json: { hasMore: false, items: [], nextCursor: null } });
		if (url.pathname.includes("/financial-institutions/fixture/policies"))
			return route.fulfill({ json: [] });
		if (url.hostname !== "127.0.0.1") return route.fulfill({ json: [] });
		return route.continue();
	});

for (const width of [1280, 390])
	test(`collapsed sections of a profile show only the changed rules at ${width}px`, async ({ page }) => {
		await page.setViewportSize({ height: 1000, width });
		await interceptProfileRequests(page);
		await page.goto("/tests/browser/fixtures/profile-rules.html", { waitUntil: "domcontentloaded" });
		const dialog = page.getByRole("dialog", { name: "Perfil Epic" });
		const summary = (title: string) => section(page, title).locator("p[aria-live]");
		await expect(summary("Fatura e parcelas")).toHaveCount(0);
		await expect(summary("Regras de cartão")).toHaveCount(0);
		await expect(summary("Cashback por loja e pagamento")).toHaveCount(0);
		await expect(summary("Empréstimos")).toHaveCount(0);

		await page.getByRole("heading", { exact: true, name: "Fatura e parcelas" }).click();
		const choose = async (label: string, option: string | RegExp) => {
			await dialog.getByRole("combobox", { exact: true, name: label }).click();
			await page.getByRole("option", { name: option }).click();
		};
		await choose("Data de fechamento da fatura", /^Inclusiva/);
		await choose("Reembolso na mesma fatura da compra", "Manter parcelas futuras");
		await page.getByRole("heading", { exact: true, name: "Fatura e parcelas" }).click();
		await expect(summary("Fatura e parcelas")).toHaveText(
			"Fechamento da fatura: inclusivo · Reembolso na mesma fatura: manter parcelas futuras",
		);
		await page.screenshot({ path: `/tmp/zaimu-section-summaries-profile-${width}.png` });

		await page.getByRole("heading", { exact: true, name: "Fatura e parcelas" }).click();
		await choose("Reembolso na mesma fatura da compra", /^Padrão \(/);
		await page.getByRole("heading", { exact: true, name: "Fatura e parcelas" }).click();
		await expect(summary("Fatura e parcelas")).toHaveText("Fechamento da fatura: inclusivo");

		await page.getByRole("heading", { exact: true, name: "Fatura e parcelas" }).click();
		await choose("Data de fechamento da fatura", /^Padrão \(/);
		await page.getByRole("heading", { exact: true, name: "Fatura e parcelas" }).click();
		await expect(summary("Fatura e parcelas")).toHaveCount(0);
	});

for (const width of [1280, 390])
	test(`collapsed sections of an institution show only the defined rules at ${width}px`, async ({
		page,
	}) => {
		await page.setViewportSize({ height: 1000, width });
		await page.goto("/tests/browser/fixtures/institution-defaults.html", {
			waitUntil: "domcontentloaded",
		});
		const summary = (title: string) => section(page, title).locator("p[aria-live]");
		await expect(summary("Fatura e parcelas")).toHaveCount(0);
		await expect(summary("Empréstimos")).toHaveCount(0);

		await page.getByRole("heading", { exact: true, name: "Fatura e parcelas" }).click();
		await page.getByRole("combobox", { exact: true, name: "Data de fechamento da fatura" }).click();
		await page.getByRole("option", { name: /^Inclusiva/ }).click();
		await page.getByRole("heading", { exact: true, name: "Fatura e parcelas" }).click();
		await expect(summary("Fatura e parcelas")).toHaveText("Fechamento da fatura: inclusivo");

		await page.getByRole("heading", { exact: true, name: "Empréstimos" }).click();
		await page.getByRole("combobox", { exact: true, name: "Contagem dos juros" }).click();
		await page.getByRole("option", { name: "Dias corridos (dias ÷ 30)" }).click();
		await page.getByRole("heading", { exact: true, name: "Empréstimos" }).click();
		await expect(summary("Empréstimos")).toHaveText(
			"Contagem dos juros: dias corridos (dias ÷ 30) · Vencimento em dia útil: não · Arredondamento da antecipação: por parcela",
		);
		await page.screenshot({ path: `/tmp/zaimu-section-summaries-institution-${width}.png` });
	});
