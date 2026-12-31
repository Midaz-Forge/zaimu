import { expect, test } from "@playwright/test";

for (const width of [375, 1280]) {
	test(`dashboard breakdown shows crypto as its own category at ${width}px`, async ({ page, baseURL }) => {
		await page.setViewportSize({ height: 900, width });
		await page.route("**/*", route =>
			new URL(route.request().url()).origin === baseURL ? route.continue() : route.abort(),
		);
		await page.goto("/tests/browser/fixtures/dashboard-balance-categories.html");
		for (const label of ["Em conta", "Renda fixa", "Renda variável", "Criptomoedas"])
			await expect(page.getByText(label, { exact: true }).first()).toBeVisible();
		await expect(page.getByText("27%").first()).toBeVisible();
		await page.waitForTimeout(500);
		expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
		await page.screenshot({
			fullPage: true,
			path: test.info().outputPath("dashboard-balance-categories.png"),
		});
	});
}
