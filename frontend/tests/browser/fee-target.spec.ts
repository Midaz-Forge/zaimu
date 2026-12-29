import { expect, test } from "@playwright/test";

for (const width of [1280, 390])
	test(`fee targets keep the statement order and show date and time at ${width}px`, async ({
		page,
		baseURL,
	}, testInfo) => {
		await page.setViewportSize({ height: 844, width });
		await page.route("**/*", route =>
			new URL(route.request().url()).origin === baseURL ? route.continue() : route.abort(),
		);
		await page.goto("/tests/browser/fixtures/fee-target.html");
		await page.getByRole("combobox").first().click();
		await expect(page.getByRole("option")).toHaveText(
			[
				/^Stary Pte\. Ltd\. · 20\/12\/2026 18:30 · R\$\s?14,51$/,
				/^Amazon · 20\/12\/2026 12:00 · R\$\s?38,66$/,
				/^Stary Pte\. Ltd\. · 20\/12\/2026 09:15 · R\$\s?14,51$/,
				/^Shopee · 20\/12\/2026 · R\$\s?31,86$/,
			],
			{ timeout: 20000 },
		);
		await page.screenshot({ path: testInfo.outputPath("fee-target.png") });
	});
