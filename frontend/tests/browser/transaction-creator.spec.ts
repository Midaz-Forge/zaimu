import { expect, test } from "@playwright/test";

for (const width of [1280, 390]) {
	test(`marks transactions with who created them at ${width}px`, async ({ baseURL, page }) => {
		await page.setViewportSize({ height: 500, width });
		await page.route("**/*", route =>
			new URL(route.request().url()).origin === baseURL
				? route.continue()
				: route.fulfill({ json: [] }),
		);
		await page.goto("/tests/browser/fixtures/transaction-creator.html", {
			waitUntil: "domcontentloaded",
		});
		const row = (id: string) => page.getByTestId(id);
		await expect(row("theirs").getByText("Ana Souza")).toBeVisible();
		await expect(row("unknown").getByText("Outra pessoa")).toBeVisible();
		await expect(row("mine").getByText("Criado por mim")).toBeVisible();
		await expect(row("mine").getByText("Outra pessoa")).toHaveCount(0);
		await expect(row("mine").locator(".border-l-4")).toHaveCount(0);
		await expect(row("theirs").locator(".border-l-4")).toHaveCount(1);
		await page.screenshot({ path: `/tmp/zaimu-transaction-creator-${width}.png` });
	});
}
