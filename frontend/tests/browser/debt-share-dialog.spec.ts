import { expect, test } from "@playwright/test";

covers({ modals: ["EditDebtShareDialog"] });

for (const width of [1280, 390]) {
	test(`edits only the viewer's own account and tags of a mirrored debt at ${width}px`, async ({
		baseURL,
		page,
	}) => {
		await page.setViewportSize({ height: 900, width });
		let saved: { body: unknown; path: string } | undefined;
		await page.route("**/*", route => {
			const request = route.request();
			const url = new URL(request.url());
			if (url.origin === baseURL) return route.continue();
			if (request.method() === "PATCH") {
				saved = { body: request.postDataJSON(), path: url.pathname };
				return route.fulfill({ json: { success: true } });
			}
			return route.fulfill({ json: [] });
		});
		await page.goto("/tests/browser/fixtures/debt-share-dialog.html", {
			waitUntil: "domcontentloaded",
		});
		await expect(page.getByText("Editar dívida")).toBeVisible();
		await expect(page.getByText("Compra rateada")).toBeVisible();
		await expect(page.getByText(/Dívida com Ana Souza/)).toBeVisible();
		await expect(page.getByText("Painho")).toBeVisible();
		await expect(page.getByText("Conta Nubank")).toBeVisible();
		await expect(page.getByRole("button", { name: "Excluir" })).toHaveCount(0);
		await page.getByRole("button", { name: "Salvar" }).click();
		await expect
			.poll(() => saved)
			.toEqual({
				body: { financialAccountId: "checking", tags: ["Painho"] },
				path: "/transactions/debt-shares/event",
			});
		await page.screenshot({ path: `/tmp/zaimu-debt-share-dialog-${width}.png` });
	});
}
