import { expect, test } from "@playwright/test";

const SHOTS = process.env.CRYPTO_ASSETS_SCREENSHOTS;

const networks = [
	{
		allowedAssetCodes: [],
		allowedDestinationIds: [],
		chainId: "68414",
		coingeckoId: "henesys",
		defaultAssetCodes: [],
		iconUrl: null,
		id: "henesys",
		knownAssetCodes: ["NXPC", "NESO"],
		name: "Henesys",
		nativeAssetCode: "NXPC",
		normalizedName: "henesys",
		status: "APPROVED",
		userId: null,
		version: 1,
	},
	{
		allowedAssetCodes: [],
		allowedDestinationIds: [],
		chainId: "43114",
		coingeckoId: "avalanche",
		defaultAssetCodes: [],
		iconUrl: null,
		id: "avalanche",
		knownAssetCodes: ["NXPC"],
		name: "Avalanche",
		nativeAssetCode: "AVAX",
		normalizedName: "avalanche",
		status: "APPROVED",
		userId: null,
		version: 1,
	},
	{
		allowedAssetCodes: [],
		allowedDestinationIds: [],
		chainId: "1",
		coingeckoId: "ethereum",
		defaultAssetCodes: [],
		iconUrl: null,
		id: "evm",
		knownAssetCodes: ["NXPC", "USDC"],
		name: "EVM",
		nativeAssetCode: "ETH",
		normalizedName: "evm",
		status: "APPROVED",
		userId: null,
		version: 1,
	},
];

for (const width of [1280, 390])
	test(`crypto assets are edited and created as price references at ${width}px`, async ({ page }) => {
		await page.setViewportSize({ height: 1000, width });
		const stored: Record<string, unknown>[] = [];
		const quotes: (Record<string, unknown> & { networkId?: string })[] = [];
		const networkQuotes: Record<string, unknown>[] = [];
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
		const sent: { body: unknown; method: string; path: string; query?: string }[] = [];
		await page.route("**/*", route => {
			const request = route.request();
			const url = new URL(request.url());
			if (url.port !== "55452") return route.continue();
			if (url.pathname.endsWith("/admin/access")) return route.fulfill({ json: { role: "ADMIN" } });
			if (url.pathname.includes("/crypto-networks")) return route.fulfill({ json: networks });
			if (!url.pathname.includes("/crypto-assets")) return route.fulfill({ json: [] });
			if (url.pathname.includes("/review/proposals")) {
				if (request.method() === "GET") return route.fulfill({ json: proposals });
				const body = request.postDataJSON() as Record<string, unknown>;
				sent.push({ body, method: request.method(), path: url.pathname });
				const proposal = proposals.find(item => url.pathname.endsWith(`/${item.id}`))!;
				proposal.status = body.action === "APPROVE" ? "APPROVED" : "REJECTED";
				return route.fulfill({ json: { id: proposal.id, status: proposal.status } });
			}
			if (url.pathname.includes("/network-quotes")) {
				const parts = url.pathname.split("/");
				const code = parts[parts.indexOf("crypto-assets") + 1]!;
				const networkId = parts[parts.indexOf("network-quotes") + 1];
				if (request.method() === "GET") return route.fulfill({ json: networkQuotes });
				const body = request.postDataJSON() as Record<string, unknown>;
				sent.push({
					body,
					method: request.method(),
					path: url.pathname.replace(/\/$/, ""),
					query: url.search,
				});
				if (request.method() === "DELETE") {
					const index = networkQuotes.findIndex(rule => rule.networkId === networkId);
					if (index >= 0) networkQuotes.splice(index, 1);
					return route.fulfill({ json: { assetCode: code, networkId } });
				}
				const rule = {
					assetCode: code,
					baseAssetCode: null,
					baseAssetUnits: null,
					baseNetworkId: null,
					networkId,
					networkName: networks.find(network => network.id === networkId)?.name ?? networkId,
					pegCurrency: null,
					...body,
				};
				const index = networkQuotes.findIndex(item => item.networkId === networkId);
				if (index >= 0) networkQuotes[index] = rule;
				else networkQuotes.push(rule);
				return route.fulfill({ json: rule });
			}
			if (url.pathname.includes("/quotes")) {
				const networkId = url.searchParams.get("networkId") ?? undefined;
				const scoped = quotes.filter(quote => quote.networkId === networkId);
				if (request.method() === "GET") return route.fulfill({ json: scoped });
				const date = url.pathname.split("/").at(-1);
				if (request.method() === "DELETE") quotes.length = 0;
				else
					quotes.push({
						date,
						networkId,
						...(request.postDataJSON() as Record<string, unknown>),
					});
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

		await page.getByRole("button", { name: "Cotações por rede de Dólar Editado" }).click();
		const networkDialog = page.getByRole("dialog");
		await expect(
			networkDialog.getByText("Nenhuma regra por rede. Todas as redes usam a cotação do ativo."),
		).toBeVisible();
		await shot("network-quotes-empty");
		await networkDialog.getByRole("button", { name: "Adicionar regra" }).click();
		await networkDialog.getByRole("combobox", { exact: true, name: "Rede" }).click();
		await page.getByRole("option", { name: "Henesys" }).click();
		await networkDialog.getByRole("combobox", { exact: true, name: "Criptomoeda de referência" }).click();
		await page.keyboard.type("USDC");
		await page.getByRole("option", { name: /^USDC - / }).click();
		await networkDialog
			.getByRole("combobox", { exact: true, name: "Rede da criptomoeda de referência" })
			.click();
		await page.getByRole("option", { name: "Avalanche" }).click();
		await shot("network-quote-form");
		await networkDialog.getByRole("button", { name: "Salvar regra" }).click();
		await expect(networkDialog.getByText("Referência de preço a USDC em Avalanche")).toBeVisible();
		expect(sent[2]).toMatchObject({
			body: {
				baseAssetCode: "USDC",
				baseAssetUnits: "1",
				baseNetworkId: "avalanche",
				pegCurrency: null,
			},
			method: "PUT",
			path: "/crypto-assets/TSTUSD/network-quotes/henesys",
		});

		await networkDialog.getByRole("button", { name: "Adicionar regra" }).click();
		await networkDialog.getByRole("combobox", { exact: true, name: "Rede" }).click();
		await page.getByRole("option", { name: "EVM" }).click();
		await networkDialog.getByRole("combobox", { name: "Cotação nesta rede" }).click();
		await page.getByRole("option", { name: "Manual (valores informados)" }).click();
		await networkDialog.getByRole("button", { name: "Salvar regra" }).click();
		await expect(networkDialog.getByText("Cotação manual da rede")).toBeVisible();
		await networkDialog.getByRole("button", { name: "Cotações manuais de TSTUSD em EVM" }).click();
		const networkQuotesDialog = page.getByRole("dialog").filter({ hasText: "Cotações - TSTUSD em EVM" });
		await expect(networkQuotesDialog.getByText("Nenhuma cotação manual informada.")).toBeVisible();
		await networkQuotesDialog.getByRole("textbox", { name: /^Valor de 1 TSTUSD/ }).fill("1,5");
		await networkQuotesDialog.getByRole("button", { name: "Salvar cotação" }).click();
		await expect(networkQuotesDialog.getByText("1,5 USD")).toBeVisible();
		expect(quotes.at(-1)).toMatchObject({
			networkId: "evm",
			price: "1.5",
			quoteCurrency: "USD",
		});
		await shot("network-quotes");
		await page.keyboard.press("Escape");
		await expect(networkQuotesDialog).toBeHidden();
		await networkDialog.getByRole("button", { name: "Remover regra de EVM" }).click();
		await page.getByRole("button", { name: "Remover esta regra?" }).click();
		await expect(
			networkDialog.getByRole("button", { name: "Cotações manuais de TSTUSD em EVM" }),
		).toBeHidden();
		await page.keyboard.press("Escape");
		await expect(networkDialog).toBeHidden();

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
