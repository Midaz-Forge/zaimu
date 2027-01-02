import { expect, type Page, test } from "@playwright/test";

const SHOTS = process.env.LOANS_SCREENSHOTS;
const LOGO =
	'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10" fill="#820ad1"/></svg>';

async function open(page: Page, baseURL: string | undefined, form: string) {
	await page.routeWebSocket("**", socket => socket.close());
	await page.route("**/*", route => {
		const url = new URL(route.request().url());
		if (url.pathname.startsWith("/test-logos/"))
			return route.fulfill({ body: LOGO, contentType: "image/svg+xml" });
		if (url.origin === baseURL) return route.continue();
		if (["fetch", "xhr"].includes(route.request().resourceType()))
			return route.fulfill({ body: "[]", contentType: "application/json" });
		return route.abort();
	});
	await page.goto(`/tests/browser/fixtures/loan-account-options.html?form=${form}`);
}

async function expectAccount(page: Page, name: string, description: string, logo: string) {
	const option = page.getByRole("option").filter({ has: page.getByText(name, { exact: true }) });
	await expect(option).toContainText(description);
	await expect(option.locator("img")).toHaveAttribute("src", `/test-logos/${logo}.svg`);
}

async function expectCashbackAccounts(page: Page) {
	await expectAccount(page, "Cashback Nubank", "12,50", "nubank");
	await expectAccount(page, "Cashback PicPay", "12,50", "picpay");
	await expectAccount(page, "Cashback Shopee", "12,50", "picpay");
	await expect(page.getByRole("option")).toHaveCount(4);
}

for (const viewport of [
	{ height: 900, width: 1280 },
	{ height: 844, width: 390 },
]) {
	const shot = async (page: Page, name: string) => {
		if (!SHOTS) return;
		await page.waitForTimeout(500);
		await page.screenshot({ path: `${SHOTS}/${name}-${viewport.width}.png` });
	};

	test(`store credit cashback accounts show their institution logo at ${viewport.width}px`, async ({
		page,
		baseURL,
	}) => {
		await page.setViewportSize(viewport);
		await open(page, baseURL, "purchase");
		await page.getByRole("button", { name: /^Compra/ }).click();
		await page.getByText("Crédito da loja", { exact: true }).click();
		await page.getByRole("button", { name: "Mais detalhes" }).click();

		await expect(page.getByRole("button", { name: "Conta de pagamento das parcelas" })).toHaveCount(0);
		const cashback = page.getByRole("button", { name: "Conta de cashback" });
		await cashback.click();
		await expectCashbackAccounts(page);
		await shot(page, "purchase-cashback");
		await page.getByRole("option", { name: /Cashback PicPay/ }).click();
		await expect(cashback.locator("img")).toHaveAttribute("src", "/test-logos/picpay.svg");
		await shot(page, "purchase-selected");
	});

	test(`loan contract cashback accounts show their institution logo at ${viewport.width}px`, async ({
		page,
		baseURL,
	}) => {
		await page.setViewportSize(viewport);
		await open(page, baseURL, "contract");
		await expect(page.getByText("Compra financiada (opcional)")).toHaveCount(0);
		await expect(page.getByRole("button", { name: "Selecionar loja" })).toHaveCount(0);
		await page.getByText("Cashback (opcional)").click();
		const cashback = page.getByRole("button", { name: "Conta de cashback" });
		await cashback.click();
		await expectCashbackAccounts(page);
		await shot(page, "contract-cashback");
		await page.getByRole("option", { name: /Cashback Nubank/ }).click();
		await expect(cashback.locator("img")).toHaveAttribute("src", "/test-logos/nubank.svg");
		await shot(page, "contract-selected");
	});

	test(`a store credit purchase is saved with its debt at ${viewport.width}px`, async ({
		page,
		baseURL,
	}) => {
		await page.setViewportSize(viewport);
		await open(page, baseURL, "purchase");
		await page.getByRole("button", { name: /^Compra/ }).click();
		await page.getByText("Crédito da loja", { exact: true }).click();
		await page.route(/\/stores\/?(\?|$)/, route =>
			route.fulfill({
				json: {
					hasMore: false,
					items: [{ id: "shopee", name: "Shopee", tags: [] }],
					nextCursor: null,
				},
			}),
		);
		await page.getByRole("button", { name: "Selecionar loja" }).click();
		await page.getByRole("option", { name: "Shopee" }).click();
		await page.locator("#loan-purchase-amount").fill("30000");
		await page.getByRole("button", { name: "Mais detalhes" }).click();

		const debt = page.getByRole("switch", { name: /É de uma dívida/ });
		await debt.click();
		await expect(page.getByText("Falta preencher: pessoa da dívida")).toBeVisible();
		const person = page.getByRole("button", { name: "Selecionar pessoa da dívida" });
		await person.scrollIntoViewIfNeeded();
		await shot(page, "debt-empty");
		await person.click();
		await shot(page, "debt-people");
		await page.getByRole("button", { name: "Ana Souza" }).click();
		await expect(person).toContainText("Ana Souza");
		await shot(page, "debt-selected");

		const request = page.waitForRequest(
			sent => sent.method() === "POST" && sent.url().endsWith("/loans/contracts"),
		);
		await page.getByRole("button", { name: "Salvar compra" }).click();
		expect((await request).postDataJSON()).toMatchObject({
			debtPersonId: "ana",
			deductCashbackFromDebt: true,
			storeName: "Shopee",
		});
	});

	test(`a store credit purchase can keep its cashback out of the debt at ${viewport.width}px`, async ({
		page,
		baseURL,
	}) => {
		await page.setViewportSize(viewport);
		await open(page, baseURL, "purchase");
		await page.getByRole("button", { name: /^Compra/ }).click();
		await page.getByText("Crédito da loja", { exact: true }).click();
		await page.route(/\/stores\/?(\?|$)/, route =>
			route.fulfill({
				json: {
					hasMore: false,
					items: [{ id: "shopee", name: "Shopee", tags: [] }],
					nextCursor: null,
				},
			}),
		);
		await page.getByRole("button", { name: "Selecionar loja" }).click();
		await page.getByRole("option", { name: "Shopee" }).click();
		await page.locator("#loan-purchase-amount").fill("30000");
		await page.getByRole("button", { name: "Mais detalhes" }).click();
		await page.getByRole("button", { name: "Conta de cashback" }).click();
		await page.getByRole("option", { name: /Cashback PicPay/ }).click();
		await page.locator("#loan-purchase-cashback-rate").fill("600");
		await page.locator("#loan-purchase-cashback-rate").blur();
		await page.getByRole("switch", { name: /É de uma dívida/ }).click();
		const person = page.getByRole("button", { name: "Selecionar pessoa da dívida" });
		await person.scrollIntoViewIfNeeded();
		await person.click();
		await page.getByRole("button", { name: "Ana Souza" }).click();
		const deduct = page.getByRole("checkbox", { name: "Desconsiderar cashback" });
		await expect(deduct).not.toBeChecked();
		await shot(page, "debt-cashback");
		await deduct.click();
		await expect(deduct).toBeChecked();
		await expect(
			page.getByText(/^O cashback não é abatido: a pessoa deve o total das parcelas/),
		).toBeVisible();
		await shot(page, "debt-no-cashback");
		const request = page.waitForRequest(
			sent => sent.method() === "POST" && sent.url().endsWith("/loans/contracts"),
		);
		await page.getByRole("button", { name: "Salvar compra" }).click();
		expect((await request).postDataJSON()).toMatchObject({
			cashbackAccountId: "picpay-rewards",
			cashbackRate: 6,
			debtPersonId: "ana",
			deductCashbackFromDebt: false,
			storeName: "Shopee",
		});
	});

	test(`a saved store credit purchase gains a debt without an institution at ${viewport.width}px`, async ({
		page,
		baseURL,
	}) => {
		await page.setViewportSize(viewport);
		await open(page, baseURL, "edit");
		await expect(page.getByText("Crédito da própria loja")).toBeVisible();
		await expect(page.getByText("Desconto em folha (recorrência de entrada)")).toHaveCount(0);
		await expect(page.getByText("Conta de pagamento", { exact: true })).toHaveCount(0);
		await page.getByRole("button", { name: "Selecionar pessoa da dívida" }).click();
		await page.getByRole("button", { name: "Ana Souza" }).click();
		const deduct = page.getByRole("checkbox", {
			name: "Desconsiderar cashback",
		});
		await expect(deduct).not.toBeChecked();
		await deduct.click();
		await shot(page, "edit-debt");
		const contract = page.waitForRequest(sent => sent.url().endsWith("/loans/store-loan/contract"));
		const debt = page.waitForRequest(sent => sent.url().endsWith("/loans/store-loan/debt"));
		await page.getByRole("button", { exact: true, name: "Salvar" }).click();
		expect((await contract).postDataJSON()).toMatchObject({ institutionId: null });
		expect((await debt).postDataJSON()).toEqual({
			debtPersonId: "ana",
			deductCashbackFromDebt: false,
		});
	});
}
