import { expect, type Page, test } from "@playwright/test";

const SHOTS = process.env.REWARDS_ACCOUNT_SCREENSHOTS;

async function open(page: Page, baseURL: string | undefined, query = "") {
	await page.route("**/*", route =>
		new URL(route.request().url()).origin === baseURL ? route.continue() : route.fulfill({ json: [] }),
	);
	await page.goto(`/tests/browser/fixtures/rewards-account.html${query}`, {
		waitUntil: "domcontentloaded",
	});
}

const draft = (page: Page) =>
	page.evaluate(() => (window as unknown as { submittedDraft?: Record<string, unknown> }).submittedDraft);

for (const width of [1280, 390]) {
	const shot = async (page: Page, name: string) => {
		if (!SHOTS) return;
		await page.waitForTimeout(500);
		await page.screenshot({ path: `${SHOTS}/${name}-${width}.png` });
	};

	test(`points conversion asks for its own reference currency at ${width}px`, async ({ page, baseURL }) => {
		await page.setViewportSize({ height: 1000, width });
		await open(page, baseURL);
		await page.getByRole("checkbox", { name: /Informar equivalente monetário/ }).check();
		await page.getByRole("textbox", { exact: true, name: "Pontos" }).fill("1000");
		await page.getByRole("combobox", { exact: true, name: "Moeda de referência" }).click();
		await page.getByRole("option", { name: /Dólar americano/ }).click();
		await page.getByRole("textbox", { name: "Valor de referência" }).fill("1000");
		await shot(page, "rewards-conversion");
		await page.getByRole("button", { exact: true, name: "Salvar" }).click();
		await expect
			.poll(() => draft(page))
			.toMatchObject({
				rewardsAccount: {
					conversionAmount: 10,
					conversionCurrency: "USD",
					conversionPoints: 1000,
					kind: "POINTS",
				},
				yieldCurrency: "BRL",
			});
	});
}

test("editing a points account keeps its reference currency and clearing the conversion removes it", async ({
	page,
	baseURL,
}) => {
	await open(page, baseURL, "?edit");
	await expect(page.getByRole("combobox", { exact: true, name: "Moeda de referência" })).toContainText(
		/Dólar americano/,
	);
	await page.getByRole("checkbox", { name: /Informar equivalente monetário/ }).uncheck();
	await page.getByRole("button", { exact: true, name: "Salvar" }).click();
	await expect
		.poll(() => draft(page))
		.toMatchObject({
			rewardsAccount: { conversionAmount: null, conversionPoints: null },
		});
	const saved = (await draft(page)) as { rewardsAccount?: Record<string, unknown> };
	expect(saved.rewardsAccount?.conversionCurrency).toBeUndefined();
});
