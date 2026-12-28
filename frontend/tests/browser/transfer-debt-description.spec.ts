import { expect, test } from "@playwright/test";

for (const width of [1280, 390]) {
	for (const dialog of ["new", "edit"] as const) {
		test(`describes the debt of a transfer to another person in the ${dialog} dialog at ${width}px`, async ({
			baseURL,
			page,
		}) => {
			await page.setViewportSize({ height: 900, width });
			await page.route("**/*", route =>
				new URL(route.request().url()).origin === baseURL
					? route.continue()
					: route.fulfill({ json: [] }),
			);
			await page.goto(`/tests/browser/fixtures/transfer-debt-description.html?dialog=${dialog}`, {
				waitUntil: "domcontentloaded",
			});
			if (dialog === "new") {
				await page.getByRole("button", { name: /Extras/ }).click();
				await page.getByText("É de uma dívida").click();
			}
			await expect(page.getByText("Forma de divisão")).toBeVisible();
			const description = page.getByLabel("Descrição da dívida");
			await expect(description).toBeVisible({ timeout: 10000 });
			if (dialog === "edit") await expect(description).toHaveValue("Aluguel");
			await description.fill("Conta de luz");
			await expect(description).toHaveValue("Conta de luz");
			await description.scrollIntoViewIfNeeded();
			await page.screenshot({ path: `/tmp/zaimu-transfer-debt-${dialog}-${width}.png` });
		});
	}
}
