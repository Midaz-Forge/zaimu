import { expect, test } from "@playwright/test";

for (const width of [1280, 390]) {
	test(`reviews program suggestions and adds catalog entries at ${width}px`, async ({ baseURL, page }) => {
		await page.setViewportSize({ height: 900, width });
		const calls: { body: unknown; path: string }[] = [];
		await page.route("**/*", async route => {
			const request = route.request();
			if (new URL(request.url()).origin === baseURL) return route.continue();
			const path = new URL(request.url()).pathname;
			calls.push({ body: request.postData() ? request.postDataJSON() : undefined, path });
			if (path.endsWith("/approve"))
				return route.fulfill({
					json: {
						id: "smiles",
						name: "Smiles",
						status: "APPROVED",
						type: "AIRLINE",
						userId: "user",
					},
				});
			if (path.endsWith("/catalog"))
				return route.fulfill({
					json: { id: "azul", name: "TudoAzul", status: "APPROVED", type: "AIRLINE", userId: null },
				});
			return route.fulfill({ json: [] });
		});
		await page.goto("/tests/browser/fixtures/admin-rewards-programs.html", {
			waitUntil: "domcontentloaded",
		});
		await expect(page.getByText("Smiles", { exact: true })).toBeVisible();
		await expect(page.getByText("LATAM Pass", { exact: true })).toBeVisible();
		await page.screenshot({ path: `/tmp/zaimu-admin-rewards-programs-${width}.png` });
		await page.getByRole("button", { name: "Aprovar" }).click();
		await expect.poll(() => calls.length).toBeGreaterThan(0);
		expect(calls.some(call => call.path.endsWith("/rewards-programs/suggestions/smiles/approve"))).toBe(
			true,
		);
		await page.getByRole("textbox", { name: "Nome do programa" }).fill("TudoAzul");
		await page.getByRole("button", { name: "Adicionar" }).click();
		await expect
			.poll(() => calls.some(call => call.path.endsWith("/rewards-programs/catalog")))
			.toBe(true);
		expect(calls.find(call => call.path.endsWith("/rewards-programs/catalog"))?.body).toEqual({
			name: "TudoAzul",
			type: "AIRLINE",
		});
	});
}
