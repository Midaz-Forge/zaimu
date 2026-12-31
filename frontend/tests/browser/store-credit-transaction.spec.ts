import { expect, test } from "@playwright/test";

for (const width of [1280, 390]) {
	test.describe(`store credit purchase at ${width}px`, () => {
		let deleted: string[];
		test.beforeEach(async ({ baseURL, page }) => {
			deleted = [];
			await page.setViewportSize({ height: 900, width });
			await page.route("**/*", route => {
				const request = route.request();
				if (new URL(request.url()).origin === baseURL) return route.continue();
				if (request.method() === "DELETE") {
					deleted.push(new URL(request.url()).pathname);
					return route.fulfill({ json: { success: true } });
				}
				if (request.url().endsWith("/batch")) {
					const { operations } = request.postDataJSON() as {
						operations: Array<{ id: string; path?: string }>;
					};
					deleted.push(...operations.map(operation => JSON.stringify(operation)));
					return route.fulfill({
						json: {
							results: operations.map(({ id }) => ({
								data: { success: true },
								id,
								status: 200,
							})),
						},
					});
				}
				return route.fulfill({ json: [] });
			});
			await page.goto("/tests/browser/fixtures/store-credit-transaction.html", {
				waitUntil: "domcontentloaded",
			});
		});

		test("shows the row like a card purchase and opens its contract", async ({ page }) => {
			await expect(page.getByText("Fone de ouvido")).toBeVisible();
			await expect(page.getByText("Crédito da loja", { exact: true })).toBeVisible();
			const details = page.getByRole("list", { name: "Detalhes da transação" }).first();
			await expect(details.getByRole("listitem")).toHaveText([
				"Crédito da loja Shopee",
				"Dívida Duda",
				"eletrônicos",
			]);
			await expect(page.getByText(/^3x R\$\s30,00$/)).toHaveCount(2);
			await page.waitForTimeout(900);
			await page.screenshot({ path: `/tmp/zaimu-store-credit-row-${width}.png` });
			await page.getByRole("button", { name: "Editar" }).first().click();
			await expect(page.getByRole("dialog", { name: "Contrato do empréstimo" })).toBeVisible();
			await page.waitForTimeout(700);
			await page.screenshot({ path: `/tmp/zaimu-store-credit-contract-${width}.png` });
		});

		test("deletes the loan, not a transaction", async ({ page }) => {
			await page.getByRole("button", { name: "Excluir" }).first().click();
			const dialog = page.getByRole("dialog", { name: "Excluir compra" });
			await expect(dialog.getByText(/suas parcelas/)).toBeVisible();
			await page.waitForTimeout(700);
			await page.screenshot({ path: `/tmp/zaimu-store-credit-delete-${width}.png` });
			await dialog.getByRole("button", { name: /^Excluir/ }).click();
			await expect.poll(() => deleted.join()).toContain("store-credit");
			expect(deleted.join()).toContain("/loans/store-credit");
		});
	});
}
