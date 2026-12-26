import { expect, test } from "@playwright/test";

for (const width of [1280, 390]) {
	for (const [origin, name] of [
		["used", "Escondida em uso"],
		["unlisted", "Nome da listagem"],
	] as const) {
		test(`names the ${origin} account of an edited transaction at ${width}px`, async ({
			baseURL,
			page,
		}) => {
			await page.setViewportSize({ height: 900, width });
			await page.route("**/*", route =>
				new URL(route.request().url()).origin === baseURL
					? route.continue()
					: route.fulfill({ json: [] }),
			);
			await page.goto(`/tests/browser/fixtures/edit-transaction-accounts.html?origin=${origin}`, {
				waitUntil: "domcontentloaded",
			});
			const trigger = page.getByRole("combobox").filter({ hasText: name });
			await expect(trigger).toBeVisible();
			await expect(page.getByText("Conta atual")).toHaveCount(0);
			await trigger.click();
			await expect(page.getByRole("option", { name })).toBeVisible();
			await expect(page.getByRole("option", { name: "Escondida sem uso" })).toHaveCount(0);
			await page.screenshot({ path: `/tmp/zaimu-edit-transaction-${origin}-${width}.png` });
		});
	}
}
