import { expect, type Page, test } from "@playwright/test";

const proposal = (page: Page) =>
	page.evaluate(() => (window as unknown as { proposal: { profiles?: unknown[] } }).proposal);

for (const width of [1280, 390])
	test(`a profile lists every institution rule and sends only the changed ones at ${width}px`, async ({
		page,
	}) => {
		await page.setViewportSize({ height: 1000, width });
		await page.route("**/*", async route => {
			const url = new URL(route.request().url());
			if (url.port === "55452" && url.pathname.replace(/\/$/, "") === "/stores")
				return route.fulfill({
					json: {
						hasMore: false,
						items: [{ id: "amazon", name: "Amazon", tags: [] }],
						nextCursor: null,
					},
				});
			if (url.port === "55452" && url.pathname.replace(/\/$/, "") === "/tags")
				return route.fulfill({
					json: { hasMore: false, items: [{ name: "Alimentação" }], nextCursor: null },
				});
			if (url.pathname.includes("/financial-institutions/fixture/policies"))
				return route.fulfill({
					json: [
						{
							countryCode: null,
							currency: null,
							effectiveDate: "2026-01-01",
							profileId: "standard",
							rules: [{ yieldFixedRate: 1 }],
							yieldPeriod: "MONTHLY",
						},
					],
				});
			if (url.hostname !== "127.0.0.1") return route.fulfill({ json: [] });
			return route.continue();
		});
		await page.goto("/tests/browser/fixtures/profile-rules.html", { waitUntil: "domcontentloaded" });
		const dialog = page.getByRole("dialog", { name: "Perfil Epic" });
		await expect(dialog.getByRole("heading", { level: 3 })).toHaveText([
			"Fatura e parcelas",
			"Regras de cartão",
			"Cashback por loja e pagamento",
			"Empréstimos",
			"Políticas de rendimento",
		]);
		await page.screenshot({ path: `/tmp/zaimu-profile-rules-collapsed-${width}.png` });
		const expand = async (title: string) => {
			await dialog.getByRole("heading", { exact: true, name: title }).click();
		};
		const choose = async (label: string, option: string | RegExp) => {
			await dialog.getByRole("combobox", { exact: true, name: label }).click();
			await page.getByRole("option", { name: option }).click();
		};

		await expand("Fatura e parcelas");
		await expect(dialog.getByText(/^Padrão \(Inclusiva/)).toBeVisible();
		await page.screenshot({ path: `/tmp/zaimu-profile-rules-invoice-${width}.png` });
		await expand("Fatura e parcelas");

		await expand("Regras de cartão");
		await expect(dialog.getByText("Padrão (Mastercard)")).toBeVisible();
		expect((await proposal(page)).profiles).toBeUndefined();
		await choose("Troca do vencimento", "Permitir ciclo extra no mesmo mês");
		await expect
			.poll(async () => (await proposal(page)).profiles)
			.toEqual([{ creditCardRules: { transitionMode: "EXTRA_CYCLE" }, id: "epic" }]);
		await choose("Recompensa do cartão", "Cashback em dinheiro");
		await dialog.getByRole("textbox", { name: "Cashback nacional" }).fill("1,30");
		await dialog.getByRole("textbox", { name: "Cashback internacional" }).fill("4,00");
		await expect
			.poll(async () => (await proposal(page)).profiles)
			.toMatchObject([
				{
					creditCardRules: {
						cashback: { internationalRate: 4, kind: "CASHBACK", rate: 1.3 },
					},
				},
			]);
		await page.screenshot({ path: `/tmp/zaimu-profile-rules-card-${width}.png` });
		await dialog.getByRole("checkbox", { name: "Recompensa rende ao longo do tempo" }).check();
		const yieldRate = dialog.getByRole("textbox", { name: "Taxa fixa" });
		await yieldRate.click();
		for (let index = 0; index < 6; index++) await yieldRate.press("Backspace");
		await yieldRate.pressSequentially("050");
		await choose("Período do rendimento", "Mensal");
		await expect
			.poll(async () => (await proposal(page)).profiles)
			.toMatchObject([
				{
					creditCardRules: {
						cashback: {
							internationalRate: 4,
							kind: "CASHBACK",
							rate: 1.3,
							yieldFixedRate: 0.5,
							yieldPeriod: "MONTHLY",
						},
					},
				},
			]);
		await dialog.getByText("Taxa fixa").scrollIntoViewIfNeeded();
		await page.screenshot({ path: `/tmp/zaimu-profile-rules-card-yield-${width}.png` });
		await choose("Recompensa do cartão", "Pontos");
		await dialog.getByRole("textbox", { name: "Pontos ganhos" }).fill("1,2");
		await choose("Moeda do gasto", /Dólar americano/);
		await expect
			.poll(async () => (await proposal(page)).profiles)
			.toMatchObject([
				{
					creditCardRules: {
						cashback: { kind: "POINTS", rate: 1.2, spendAmount: 1, spendCurrency: "USD" },
					},
				},
			]);
		await dialog.getByRole("textbox", { name: "Pontos ganhos" }).scrollIntoViewIfNeeded();
		await page.screenshot({ path: `/tmp/zaimu-profile-rules-points-${width}.png` });
		await dialog.getByRole("checkbox", { name: /Converter pontos/ }).check();
		await dialog.getByRole("textbox", { name: "Pontos da conversão" }).fill("1000");
		await choose("Moeda de referência", /Dólar americano/);
		await dialog.getByRole("textbox", { name: "Valor de referência" }).fill("10");
		await expect
			.poll(async () => (await proposal(page)).profiles)
			.toMatchObject([
				{
					creditCardRules: {
						cashback: {
							conversionAmount: 10,
							conversionCurrency: "USD",
							conversionPoints: 1000,
							kind: "POINTS",
						},
					},
				},
			]);
		await page.screenshot({ path: `/tmp/zaimu-profile-rules-points-conversion-${width}.png` });
		await choose("Recompensa do cartão", /^Padrão \(/);
		await choose("Troca do vencimento", /^Padrão \(/);
		await expect.poll(async () => (await proposal(page)).profiles).toBeUndefined();
		await expand("Regras de cartão");

		await expand("Cashback por loja e pagamento");
		await expect(dialog.getByText(/Regras da instituição: Cartão black 1,2%/)).toBeVisible();
		await expect(dialog.getByRole("combobox", { name: "Regras de cashback" })).toHaveCount(0);
		await dialog.getByRole("button", { name: "Adicionar regra" }).click();
		await dialog.getByLabel("Nome da regra").fill("Amazon");
		await dialog.getByRole("textbox", { name: "Cashback" }).fill("300");
		await expect(dialog.getByText("Moeda da conta", { exact: true })).toBeVisible();
		await expect(dialog.getByText("Receber na moeda da compra")).toHaveCount(0);
		await dialog.getByRole("button", { name: "Selecionar tags" }).click();
		await page.getByText("Alimentação", { exact: true }).click();
		await page.keyboard.press("Escape");
		await dialog.getByRole("button", { name: "Selecionar loja" }).nth(1).click();
		await page.getByRole("button", { name: "Amazon" }).last().click();
		await dialog.getByRole("checkbox", { name: "Platinum" }).check();
		await expect
			.poll(async () => (await proposal(page)).profiles)
			.toMatchObject([
				{
					creditCardRules: {
						cashbackRules: [
							{
								assetCode: "BRL",
								cardTiers: ["Platinum"],
								name: "Amazon",
								rate: 3,
								restrictedStore: "Amazon",
								tags: ["Alimentação"],
							},
						],
					},
					id: "epic",
				},
			]);
		await page.screenshot({ path: `/tmp/zaimu-profile-rules-cashback-${width}.png` });
		await expand("Cashback por loja e pagamento");

		await expand("Empréstimos");
		await expand("Políticas de rendimento");
		await expect(dialog.getByText("Padrão da instituição", { exact: true })).toBeVisible();
		await page.screenshot({ path: `/tmp/zaimu-profile-rules-yield-${width}.png` });
	});
