import { expect, test } from "@playwright/test";

for (const width of [1280, 390]) {
	test.describe(`suggested transfer row at ${width}px`, () => {
		test.beforeEach(async ({ baseURL, page }) => {
			await page.setViewportSize({ height: 900, width });
			await page.route("**/*", route => {
				const request = route.request();
				if (new URL(request.url()).origin === baseURL) return route.continue();
				if (!request.url().endsWith("/batch")) return route.fulfill({ json: [] });
				const { operations } = request.postDataJSON() as { operations: Array<{ id: string }> };
				return route.fulfill({
					json: {
						results: operations.map(({ id }) => ({ data: { success: true }, id, status: 200 })),
					},
				});
			});
			await page.goto("/tests/browser/fixtures/suggested-transfer.html", {
				waitUntil: "domcontentloaded",
			});
		});

		test("opens the decision of the row's only pair and closes after settling it", async ({ page }) => {
			const chip = page.getByRole("button", { name: "Analisar transferência sugerida: Pix enviado" });
			await expect(chip).toBeVisible();
			await expect(page.getByRole("button", { name: /sugerida: Mercado/ })).toHaveCount(0);
			await page.waitForTimeout(900);
			await page.screenshot({ path: `/tmp/zaimu-suggested-transfer-row-${width}.png` });
			await chip.click();
			const dialog = page.getByRole("dialog", { name: "Transferência sugerida" });
			await expect(dialog.getByText("Pix recebido")).toBeVisible();
			await expect(dialog.getByRole("button", { name: "Voltar às sugestões" })).toHaveCount(0);
			await page.waitForTimeout(700);
			await page.screenshot({ path: `/tmp/zaimu-suggested-transfer-decision-${width}.png` });
			await dialog.getByRole("button", { name: "Combinar" }).click();
			await expect(dialog.getByText(/formam uma única transferência/)).toBeVisible();
			await expect(page.getByRole("dialog")).toHaveCount(0);
			await expect(chip).toHaveCount(0);
		});

		test("lists only the row's pairs when it has several", async ({ page }) => {
			await page.getByRole("button", { name: "Analisar transferência sugerida: Depósito" }).click();
			const dialog = page.getByRole("dialog");
			await expect(dialog.getByRole("article")).toHaveCount(2);
			await expect(dialog.getByText("Pix enviado")).toHaveCount(0);
			await page.waitForTimeout(700);
			await page.screenshot({ path: `/tmp/zaimu-suggested-transfer-list-${width}.png` });
			await dialog.getByRole("button", { name: "Ver 2 transações" }).first().click();
			await dialog.getByRole("button", { name: "Voltar às sugestões" }).click();
			await expect(dialog.getByRole("article")).toHaveCount(2);
		});

		test("the notice still lists every pair after a row review", async ({ page }) => {
			await page.getByRole("button", { name: "Analisar transferência sugerida: Pix enviado" }).click();
			await page.getByRole("dialog").getByRole("button", { name: "Cancelar" }).click();
			await expect(page.getByRole("dialog")).toHaveCount(0);
			await page.getByRole("button", { name: "Ver transferências" }).click();
			await expect(page.getByRole("dialog").getByRole("article")).toHaveCount(3);
		});
	});
}
