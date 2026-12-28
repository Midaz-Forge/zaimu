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

	test(`store credit accounts show their institution logo at ${viewport.width}px`, async ({
		page,
		baseURL,
	}) => {
		await page.setViewportSize(viewport);
		await open(page, baseURL, "purchase");
		await page.getByRole("button", { name: /^Compra/ }).click();
		await page.getByText("Crédito da loja", { exact: true }).click();
		await page.getByRole("button", { name: "Mais detalhes" }).click();

		await page.getByRole("button", { name: "Conta de pagamento das parcelas" }).click();
		await expectAccount(page, "Conta Nubank", "Conta corrente", "nubank");
		await shot(page, "purchase-payment");
		await page.getByRole("option", { name: /Conta Nubank/ }).click();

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
		await page.getByText("Compra financiada (opcional)").click();
		const cashback = page.getByRole("button", { name: "Conta de cashback" });
		await cashback.click();
		await expectCashbackAccounts(page);
		await shot(page, "contract-cashback");
		await page.getByRole("option", { name: /Cashback Nubank/ }).click();
		await expect(cashback.locator("img")).toHaveAttribute("src", "/test-logos/nubank.svg");
		await shot(page, "contract-selected");
	});
}
