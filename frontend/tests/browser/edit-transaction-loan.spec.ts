import { expect, test } from "@playwright/test";

for (const width of [1280, 390]) {
	test(`associates an existing expense with a loan at ${width}px`, async ({ baseURL, page }) => {
		const writes: { body: unknown; path: string }[] = [];
		await page.setViewportSize({ height: 900, width });
		await page.route("**/*", route => {
			const request = route.request();
			const { origin, pathname } = new URL(request.url());
			if (["PATCH", "POST"].includes(request.method()) && /\/(loans|transactions)\//.test(pathname))
				writes.push({ body: request.postDataJSON(), path: pathname });
			if (/\/loans\/car\/contract$/.test(pathname)) return route.fulfill({ json: { revision: 3 } });
			if (/\/(loans\/car\/associate-transaction|transactions\/transaction)$/.test(pathname))
				return route.fulfill({ json: { id: "transaction" } });
			return origin === baseURL ? route.continue() : route.fulfill({ json: [] });
		});
		await page.goto("/tests/browser/fixtures/edit-transaction-loan.html", {
			waitUntil: "domcontentloaded",
		});
		const select = page.getByRole("combobox", { name: "Pagamento de empréstimo" });
		const save = page.getByRole("button", { name: "Salvar" });

		await select.click();
		await page.getByRole("option", { name: /Reforma/ }).click();
		const conflict = page.getByText(/contrato começa em 15\/02\/2026/);
		await expect(conflict).toBeVisible();
		await conflict.scrollIntoViewIfNeeded();
		await expect(save).toBeDisabled();
		await page.screenshot({ path: `/tmp/zaimu-edit-transaction-loan-blocked-${width}.png` });

		await select.click();
		await page.getByRole("option", { name: /Carro/ }).click();
		await expect(save).toBeEnabled();
		const order = page.getByRole("combobox", { name: "Parcelas do empréstimo" });
		await expect(order).toBeVisible();
		await order.click();
		await page.getByRole("option", { name: "Últimas parcelas" }).click();
		await page.screenshot({ path: `/tmp/zaimu-edit-transaction-loan-${width}.png` });
		await save.click();
		await expect.poll(() => writes.length).toBe(2);
		expect(writes[0]!.path).toMatch(/\/transactions\/transaction$/);
		expect(writes[1]!.path).toMatch(/\/loans\/car\/associate-transaction$/);
		expect(writes[1]!.body).toEqual({
			expectedRevision: 3,
			mode: "BACK",
			transactionId: "transaction",
		});
	});

	test(`names the loan an expense already pays at ${width}px`, async ({ baseURL, page }) => {
		await page.setViewportSize({ height: 900, width });
		await page.route("**/*", route =>
			new URL(route.request().url()).origin === baseURL
				? route.continue()
				: route.fulfill({ json: [] }),
		);
		await page.goto("/tests/browser/fixtures/edit-transaction-loan.html?linked", {
			waitUntil: "domcontentloaded",
		});
		const notice = page.getByText(/Esta transação paga o empréstimo/);
		await expect(notice).toContainText("Carro");
		await expect(page.getByRole("combobox", { name: "Pagamento de empréstimo" })).toHaveCount(0);
		await expect(page.getByRole("combobox", { name: "Parcelas do empréstimo" })).toHaveCount(0);
		await notice.scrollIntoViewIfNeeded();
		await page.screenshot({ path: `/tmp/zaimu-edit-transaction-loan-linked-${width}.png` });
	});
}
