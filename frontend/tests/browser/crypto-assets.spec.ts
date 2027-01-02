import { expect, test } from "@playwright/test";

const SHOTS = process.env.CRYPTO_ASSETS_SCREENSHOTS;

for (const width of [1280, 390])
	test(`crypto assets are edited and created as price references at ${width}px`, async ({ page }) => {
		await page.setViewportSize({ height: 1000, width });
		const stored: Record<string, unknown>[] = [];
		const quotes: Record<string, unknown>[] = [];
		const proposals: Record<string, unknown>[] = [
			{
				assetCode: "PENDX",
				authorId: "owner",
				authorName: "Owner",
				baseAssetCode: null,
				baseAssetUnits: null,
				createdAt: "2026-01-02T12:00:00.000Z",
				decimals: 6,
				id: "proposal-1",
				name: "Token Pendente",
				pegCurrency: "USD",
				reason: null,
				reviewedAt: null,
				reviewerId: null,
				status: "PENDING",
			},
		];
		const sent: { body: unknown; method: string; path: string }[] = [];
		await page.route("**/*", route => {
			const request = route.request();
			const url = new URL(request.url());
			if (url.port !== "55452") return route.continue();
			if (url.pathname.endsWith("/admin/access")) return route.fulfill({ json: { role: "ADMIN" } });
			if (!url.pathname.includes("/crypto-assets")) return route.fulfill({ json: [] });
			if (url.pathname.includes("/review/proposals")) {
				if (request.method() === "GET") return route.fulfill({ json: proposals });
				const body = request.postDataJSON() as Record<string, unknown>;
				sent.push({ body, method: request.method(), path: url.pathname });
				const proposal = proposals.find(item => url.pathname.endsWith(`/${item.id}`))!;
				proposal.status = body.action === "APPROVE" ? "APPROVED" : "REJECTED";
				return route.fulfill({ json: { id: proposal.id, status: proposal.status } });
			}
			if (url.pathname.includes("/quotes")) {
				if (request.method() === "GET") return route.fulfill({ json: quotes });
				const date = url.pathname.split("/").at(-1);
				if (request.method() === "DELETE") quotes.length = 0;
				else quotes.push({ date, ...(request.postDataJSON() as Record<string, unknown>) });
				return route.fulfill({ json: { date } });
			}
			if (request.method() === "GET") return route.fulfill({ json: stored });
			const body = request.postDataJSON() as Record<string, unknown>;
			sent.push({ body, method: request.method(), path: url.pathname.replace(/\/$/, "") });
			const code = (body.code as string | undefined) ?? url.pathname.split("/").at(-1);
			const index = stored.findIndex(asset => asset.code === code);
			const saved = { decimals: 6, marketQuote: false, ...stored[index], ...body, code };
			if (index >= 0) stored[index] = saved;
			else stored.push(saved);
			return route.fulfill({ json: saved });
		});
		const shot = async (name: string) => {
			if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}-${width}.png` });
		};
		await page.goto("/tests/browser/fixtures/crypto-assets.html", { waitUntil: "domcontentloaded" });
		await page.getByRole("heading", { name: "Catálogo global" }).click();
		await expect(page.getByText("413 criptomoedas")).toBeVisible();
		await shot("list");

		await page.getByRole("button", { name: "Criar criptomoeda" }).click();
		const dialog = page.getByRole("dialog");
		await dialog.getByRole("textbox", { name: /^Nome/ }).fill("Dólar Teste");
		await dialog.getByRole("textbox", { name: /^Símbolo/ }).fill("tstusd");
		await dialog.getByRole("combobox", { name: "Criptomoeda de referência" }).click();
		await page.keyboard.type("USDC");
		await page.getByRole("option", { name: /^USDC - / }).click();
		await expect(dialog.getByRole("textbox", { name: /^Casas decimais/ })).toHaveValue("6");
		const units = dialog.getByRole("textbox", { name: /^1 USDC em TSTUSD/ });
		await expect(units).toHaveValue("1");
		await units.fill("0");
		await expect(dialog.getByRole("button", { name: "Salvar" })).toBeDisabled();
		await units.fill("100000");
		await shot("create");
		await dialog.getByRole("button", { name: "Salvar" }).click();
		await expect(dialog).toBeHidden();
		expect(sent[0]).toMatchObject({
			body: {
				baseAssetCode: "USDC",
				baseAssetUnits: "100000",
				code: "TSTUSD",
				decimals: 6,
				name: "Dólar Teste",
				pegCurrency: null,
			},
			method: "POST",
		});

		await page.getByRole("textbox", { name: "Buscar criptomoeda" }).fill("tstusd");
		await expect(page.getByText("Referência de preço a USDC (1 USDC = 100000 TSTUSD)")).toBeVisible();
		await shot("reference");
		await page.getByRole("button", { name: "Editar Dólar Teste" }).click();
		await expect(dialog.getByRole("textbox", { name: /^Símbolo/ })).toBeDisabled();
		await dialog.getByRole("textbox", { name: /^Nome/ }).fill("Dólar Editado");
		const decimals = dialog.getByRole("textbox", { name: "Casas decimais (6 a 18)" });
		await decimals.fill("5");
		await expect(dialog.getByRole("button", { name: "Salvar" })).toBeDisabled();
		await decimals.fill("8");
		await dialog.getByRole("combobox", { name: "Cotação" }).click();
		await page.getByRole("option", { name: "Paridade com moeda fiduciária" }).click();
		await shot("edit");
		await dialog.getByRole("button", { name: "Salvar" }).click();
		await expect(dialog).toBeHidden();
		await expect(page.getByText("TSTUSD - Dólar Editado")).toBeVisible();
		expect(sent[1]).toMatchObject({
			body: {
				baseAssetCode: null,
				baseAssetUnits: null,
				decimals: 8,
				name: "Dólar Editado",
				pegCurrency: "USD",
			},
			method: "PATCH",
		});
		await expect(page.getByText(/^Paridade com USD · 8 casas decimais$/)).toBeVisible();

		await page.getByRole("button", { name: "Cotações de Dólar Editado" }).click();
		await expect(dialog.getByText("Nenhuma cotação manual informada.")).toBeVisible();
		await dialog.getByRole("textbox", { name: /^Valor de 1 TSTUSD/ }).fill("1,08");
		await dialog.getByRole("button", { name: "Salvar cotação" }).click();
		await expect(dialog.getByText("1,08 USD")).toBeVisible();
		expect(quotes).toMatchObject([{ price: "1.08", quoteCurrency: "USD" }]);
		await shot("quotes");
		await dialog.getByRole("button", { name: /^Excluir cotação/ }).click();
		await dialog.page().getByRole("button", { name: "Excluir esta cotação?" }).click();
		await expect(dialog.getByText("Nenhuma cotação manual informada.")).toBeVisible();
		await page.keyboard.press("Escape");
		await expect(dialog).toBeHidden();

		await page.getByRole("heading", { name: "Revisão de criptomoedas" }).click();
		await expect(page.getByText("1 sugestão - 1 pendente")).toBeVisible();
		await expect(page.getByText("PENDX - Token Pendente")).toBeVisible();
		await expect(page.getByText(/Paridade com USD · 6 casas decimais/)).toBeVisible();
		await expect(page.getByText(/Autor: Owner/)).toBeVisible();
		const approve = page.getByRole("button", { name: "Aprovar" });
		const reject = page.getByRole("button", { name: "Rejeitar" });
		await expect(reject).toBeDisabled();
		await page.getByRole("textbox", { name: "Motivo da revisão" }).fill("Revisado");
		await expect(reject).toBeEnabled();
		await shot("review");
		await approve.click();
		await expect
			.poll(() => sent.at(-1))
			.toEqual({
				body: { action: "APPROVE", reason: "Revisado" },
				method: "POST",
				path: "/crypto-assets/review/proposals/proposal-1",
			});
		await expect(page.getByText("PENDX - Token Pendente")).toBeHidden();
	});
