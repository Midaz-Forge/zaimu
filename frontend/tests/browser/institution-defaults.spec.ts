import { expect, test } from "@playwright/test";

for (const width of [1280, 390])
	test(`rules nobody informed name the value of their default at ${width}px`, async ({ page }) => {
		await page.setViewportSize({ height: 1000, width });
		await page.goto("/tests/browser/fixtures/institution-defaults.html", {
			waitUntil: "domcontentloaded",
		});
		await page.getByRole("heading", { name: "Fatura e parcelas" }).click();
		await page.getByRole("heading", { name: "Empréstimos" }).click();
		const field = (name: string) => page.getByRole("combobox", { exact: true, name });
		await expect(field("Reembolso na mesma fatura da compra")).toContainText(
			"Padrão (Cancelar parcelas futuras)",
		);
		await expect(field("Reembolso em outra fatura")).toContainText("Padrão (Manter parcelas futuras)");
		await expect(field("Contagem dos juros")).toContainText("Padrão (Mensal (meses cheios))");
		await page.waitForTimeout(400);
		await page.screenshot({ fullPage: true, path: `/tmp/zaimu-institution-defaults-${width}.png` });

		const proposal = () => page.evaluate(() => (window as unknown as { proposal: unknown }).proposal);
		expect(await proposal()).toEqual({});
		await field("Reembolso em outra fatura").click();
		await page.getByRole("option", { exact: true, name: "Manter parcelas futuras" }).click();
		await expect.poll(proposal).toEqual({ creditRefundLaterStatementPolicy: "KEEP_INSTALLMENTS" });
		await field("Reembolso em outra fatura").click();
		await page.getByRole("option", { name: /^Padrão \(/ }).click();
		await expect.poll(proposal).toEqual({});
	});

for (const width of [1280, 390])
	test(`the institution cashback yield is optional and fixed at ${width}px`, async ({ page }) => {
		await page.setViewportSize({ height: 1000, width });
		await page.goto("/tests/browser/fixtures/institution-defaults.html", {
			waitUntil: "domcontentloaded",
		});
		await page.getByRole("heading", { name: "Cashback por loja e pagamento" }).click();
		const proposal = () => page.evaluate(() => (window as unknown as { proposal: unknown }).proposal);
		expect(await proposal()).toEqual({});
		await page.getByRole("checkbox", { name: "Cashback rende ao longo do tempo" }).check();
		await page.getByRole("combobox", { exact: true, name: "Período do rendimento" }).click();
		await page.getByRole("option", { name: "Mensal" }).click();
		await expect.poll(proposal).toMatchObject({
			creditCardRules: { cashbackYield: { fixedRate: 10, period: "MONTHLY" } },
		});
		await page.getByRole("textbox", { name: "Taxa fixa" }).scrollIntoViewIfNeeded();
		await page.waitForTimeout(400);
		await page.screenshot({ fullPage: true, path: `/tmp/zaimu-institution-cashback-yield-${width}.png` });
		await page.getByRole("checkbox", { name: "Cashback rende ao longo do tempo" }).uncheck();
		await expect.poll(proposal).toEqual({});
	});
