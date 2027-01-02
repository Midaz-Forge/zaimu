import { expect, type Page, test } from "@playwright/test";

const evm = "0xf8b1a2c3d4e5f60718293a4b5c6d7e8f901b4410";
const network = (id: string, name: string, extra = {}) => ({
	allowedAssetCodes: [],
	allowedDestinationIds: [],
	chainId: null,
	coingeckoId: null,
	iconUrl: null,
	id,
	knownAssetCodes: [],
	name,
	normalizedName: name.toLowerCase(),
	status: "APPROVED",
	userId: null,
	version: 1,
	...extra,
});
const address = (id: string, networkId: string, value: string, extra = {}) => ({
	address: value,
	error: null,
	financialAccountId: "wallet",
	id,
	lastSyncedAt: "2026-12-29T12:00:00.000Z",
	networkId,
	status: "IDLE",
	supported: true,
	...extra,
});

async function serveApi(page: Page) {
	const saved: { body: unknown; method: string; path: string }[] = [];
	await page.route(
		url => url.port === "55452" || !["127.0.0.1", "localhost"].includes(url.hostname),
		async route => {
			const request = route.request();
			const { pathname } = new URL(request.url());
			const headers = {
				"access-control-allow-credentials": "true",
				"access-control-allow-headers": "*, content-type, x-currency",
				"access-control-allow-methods": "*, PUT, DELETE, PATCH",
				"access-control-allow-origin": new URL(page.url()).origin,
			};
			if (request.method() === "OPTIONS") return route.fulfill({ headers, status: 204 });
			if (request.method() !== "GET") {
				saved.push({
					body: request.postData() ? request.postDataJSON() : null,
					method: request.method(),
					path: pathname,
				});
				return route.fulfill({ headers, json: { queued: 1, success: true } });
			}
			if (pathname.replace(/\/$/, "").endsWith("/transactions"))
				return route.fulfill({
					headers,
					json: { days: [], hasMore: false, nextCursor: null },
				});
			if (pathname.replace(/\/$/, "").endsWith("/crypto-networks"))
				return route.fulfill({
					headers,
					json: [
						network("eth", "Ethereum", { chainId: "1", coingeckoId: "ethereum" }),
						network("btc", "Bitcoin", { coingeckoId: "bitcoin" }),
						network("sol", "Solana", { coingeckoId: "solana" }),
						network("base", "Base", { chainId: "8453", coingeckoId: "base" }),
						network("poly", "Polygon"),
					],
				});
			if (pathname.replace(/\/$/, "").endsWith("/chain-sync"))
				return route.fulfill({
					headers,
					json: {
						addresses: [
							address("1", "eth", evm),
							address("2", "btc", "bc1qjw3h8m0z7k5v2n9x4c6t1rutmtp", { status: "RUNNING" }),
							address("3", "sol", "DYZiQ8v7bWm3kLx9Tn2pRc5sFh6gJd4aEuso4RY", {
								error: "O explorer está indisponível. Tentaremos de novo.",
								status: "FAILED",
							}),
							address("4", "base", evm, { status: "UNSUPPORTED", supported: false }),
						],
						duplicates: [
							{
								amount: "40",
								assetCode: "USDC",
								direction: "OUT",
								entryAmount: "40.1",
								entryDate: "2026-03-11",
								entryDescription: "Pagamento do João",
								financialAccountId: "wallet",
								hash: "0xabc",
								id: "dup",
								networkId: "eth",
								occurredAt: "2026-03-10T15:00:00.000Z",
							},
						],
						tokens: [
							{
								contract: "0x1234567890abcdef1234567890abcdef12345678",
								count: 3,
								decimals: 6,
								financialAccountIds: ["wallet"],
								ignored: false,
								lastAt: "2026-03-10T15:00:00.000Z",
								name: "Claim rewards at a-very-long-scam-domain.example",
								networkId: "eth",
								symbol: "USDC",
							},
						],
					},
				});
			return route.fulfill({ headers, json: [] });
		},
	);
	return saved;
}

for (const width of [1280, 390]) {
	test(`shows, reviews and links the addresses of an account at ${width}px`, async ({ page }) => {
		await page.setViewportSize({ height: 900, width });
		const saved = await serveApi(page);
		await page.goto("/tests/browser/fixtures/account-addresses.html");
		await expect(page.getByRole("button", { name: "Vincular endereço" })).toBeVisible();
		await page.screenshot({ path: `/tmp/zaimu-addresses-card-${width}.png` });

		await page.getByRole("button", { name: "Endereços da conta" }).click();
		const dialog = page.getByRole("dialog", { name: /Endereços de/ });
		const groupOf = (value: string) =>
			dialog
				.locator("li")
				.filter({ has: page.locator(`[title="${value}"]`) })
				.first();
		const evmGroup = groupOf(evm);
		const btcGroup = groupOf("bc1qjw3h8m0z7k5v2n9x4c6t1rutmtp");
		const solGroup = groupOf("DYZiQ8v7bWm3kLx9Tn2pRc5sFh6gJd4aEuso4RY");
		await expect(evmGroup.getByRole("button", { name: /^Expandir / })).toHaveAttribute(
			"aria-expanded",
			"false",
		);
		await expect(dialog.getByText("Sem busca automática nesta rede")).toBeHidden();
		await expect(dialog.getByText("Sincronizando…")).toBeHidden();
		await expect(dialog.getByText("O explorer está indisponível.")).toBeHidden();
		await page.screenshot({ path: `/tmp/zaimu-addresses-dialog-${width}.png` });

		await evmGroup.getByRole("button", { name: /^Expandir / }).click();
		await btcGroup.getByRole("button", { name: /^Expandir / }).click();
		await solGroup.getByRole("button", { name: /^Expandir / }).click();
		await expect(dialog.getByText("Sem busca automática nesta rede")).toBeVisible();
		await expect(dialog.getByRole("link", { name: "Powered by Routescan.io APIs" })).toHaveAttribute(
			"href",
			"https://routescan.io",
		);
		await expect(dialog.getByText("Sincronizando…")).toBeVisible();
		await expect(dialog.getByText("O explorer está indisponível.")).toBeVisible();
		await evmGroup.getByRole("button", { name: /^Minimizar / }).click();
		await expect(dialog.getByText("Sem busca automática nesta rede")).toBeHidden();
		await expect(evmGroup.getByText("2 redes")).toBeVisible();
		await evmGroup.getByRole("button", { name: /^Expandir / }).click();
		await page.screenshot({ path: `/tmp/zaimu-addresses-expanded-${width}.png` });

		await dialog.getByRole("button", { name: "É a mesma" }).click();
		await expect
			.poll(() => saved.at(-1))
			.toEqual({ body: { action: "LINK" }, method: "POST", path: "/chain-sync/records/dup/resolve" });
		await dialog.getByRole("button", { name: "Ignorar" }).scrollIntoViewIfNeeded();
		await page.screenshot({ path: `/tmp/zaimu-addresses-review-${width}.png` });
		await dialog.getByRole("button", { name: "Ignorar" }).click();
		await expect
			.poll(() => saved.at(-1)?.body)
			.toEqual({
				assetCode: null,
				contract: "0x1234567890abcdef1234567890abcdef12345678",
				networkId: "eth",
			});

		await dialog.getByRole("button", { name: "Vincular endereço" }).click();
		await dialog.getByText("Ex: Ethereum, Polygon").click();
		await page.getByRole("option", { name: "Ethereum" }).click();
		await page.getByRole("option", { name: "Base" }).click();
		await page.keyboard.press("Escape");
		await dialog.getByLabel("Endereço público").fill(evm);
		await page.screenshot({ path: `/tmp/zaimu-addresses-form-${width}.png` });
		await dialog.getByRole("button", { exact: true, name: "Vincular" }).click();
		await expect
			.poll(() => saved.at(-1))
			.toEqual({
				body: { address: evm, financialAccountId: "wallet", networkIds: ["eth", "base"] },
				method: "POST",
				path: "/chain-sync/addresses",
			});

		await evmGroup.getByRole("button", { name: /^Minimizar / }).click();
		await evmGroup.getByRole("button", { name: "Adicionar rede" }).click();
		await expect(evmGroup.getByRole("button", { name: /^Minimizar / })).toHaveAttribute(
			"aria-expanded",
			"true",
		);
		await evmGroup.getByText("Ex: Ethereum, Polygon").click();
		await page.getByRole("option", { name: "Polygon" }).click();
		await page.keyboard.press("Escape");
		await page.screenshot({ path: `/tmp/zaimu-addresses-add-network-${width}.png` });
		await evmGroup.getByRole("button", { exact: true, name: "Adicionar" }).click();
		await expect
			.poll(() => saved.at(-1))
			.toEqual({
				body: { address: evm, financialAccountId: "wallet", networkIds: ["poly"] },
				method: "POST",
				path: "/chain-sync/addresses",
			});

		await evmGroup.getByRole("button", { exact: true, name: "Remover endereço" }).click();
		await evmGroup
			.getByRole("button", { name: "Remover o endereço e todas as redes? Os lançamentos ficam." })
			.click();
		await expect
			.poll(() =>
				saved
					.filter(entry => entry.method === "DELETE")
					.map(entry => entry.path)
					.sort(),
			)
			.toEqual(["/chain-sync/addresses/1", "/chain-sync/addresses/4"]);
		expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
			true,
		);
	});

	test(`connects a browser wallet and selects its network at ${width}px`, async ({ page }) => {
		const walletAddress = "0x1234567890abcdef1234567890abcdef12345678";
		await page.setViewportSize({ height: 900, width });
		await page.addInitScript(address => {
			const provider = {
				request: async ({ method }: { method: string }) => {
					if (method === "eth_requestAccounts") return [address];
					if (method === "eth_chainId") return "0x1";
					throw new Error(method);
				},
			};
			window.addEventListener("eip6963:requestProvider", () => {
				window.dispatchEvent(
					new CustomEvent("eip6963:announceProvider", {
						detail: {
							info: { icon: "", name: "MetaMask", rdns: "io.metamask", uuid: "meta-1" },
							provider,
						},
					}),
				);
			});
		}, walletAddress);
		const saved = await serveApi(page);
		await page.goto("/tests/browser/fixtures/account-addresses.html");
		await page.getByRole("button", { name: "Endereços da conta" }).click();
		const dialog = page.getByRole("dialog", { name: /Endereços de/ });
		await dialog.getByRole("button", { name: "Vincular endereço" }).click();
		await dialog.getByRole("button", { name: "Conectar carteira" }).click();
		await expect(dialog.getByLabel("Endereço público")).toHaveValue(walletAddress);
		const form = dialog.locator("form");
		await expect(form.getByText("Ethereum")).toBeVisible();
		await page.screenshot({ path: `/tmp/zaimu-addresses-wallet-${width}.png` });
		await dialog.getByRole("button", { exact: true, name: "Vincular" }).click();
		await expect
			.poll(() => saved.at(-1))
			.toEqual({
				body: { address: walletAddress, financialAccountId: "wallet", networkIds: ["eth"] },
				method: "POST",
				path: "/chain-sync/addresses",
			});
		expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
			true,
		);
	});

	test(`creates a crypto asset from an unknown token and launches it at ${width}px`, async ({ page }) => {
		await page.setViewportSize({ height: 900, width });
		const saved = await serveApi(page);
		await page.goto("/tests/browser/fixtures/account-addresses.html");
		await page.getByRole("button", { name: "Endereços da conta" }).click();
		const dialog = page.getByRole("dialog", { name: /Endereços de/ });
		await dialog.getByRole("button", { name: "Criar criptomoeda" }).scrollIntoViewIfNeeded();
		await dialog.getByRole("button", { name: "Criar criptomoeda" }).click();
		const create = page.getByRole("dialog", { name: "Criar criptomoeda" });
		await expect(create.getByRole("textbox", { name: /^Símbolo/ })).toHaveValue("USDC");
		await expect(create.getByRole("textbox", { name: /^Casas decimais/ })).toHaveValue("6");
		await expect(create.getByText("Cada unidade vale 1 USD.")).toBeVisible();
		await create.getByRole("textbox", { name: /^Nome/ }).fill("MetaMask USD");
		await create.getByRole("textbox", { name: /^Símbolo/ }).fill("musd");
		await page.screenshot({ path: `/tmp/zaimu-addresses-create-token-${width}.png` });
		await create.getByRole("button", { name: "Criar e lançar" }).click();
		await expect(create).toBeHidden();
		await expect
			.poll(() => saved.at(-1))
			.toEqual({
				body: {
					contract: "0x1234567890abcdef1234567890abcdef12345678",
					networkId: "eth",
					newAsset: {
						baseAssetCode: null,
						baseAssetUnits: null,
						code: "MUSD",
						decimals: 6,
						name: "MetaMask USD",
						pegCurrency: "USD",
					},
				},
				method: "POST",
				path: "/chain-sync/tokens",
			});
		expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
			true,
		);
	});

	test(`opens the account addresses from the statement actions at ${width}px`, async ({ page }) => {
		await page.setViewportSize({ height: 900, width });
		await serveApi(page);
		await page.goto("/tests/browser/fixtures/account-addresses.html");
		await page.addStyleTag({
			content: "*, *::before, *::after { animation: none !important; transition: none !important; }",
		});
		await page
			.getByRole("button", { name: /^Extrato/ })
			.first()
			.click();
		await expect(page.getByRole("dialog", { name: /Extrato · Phantom/ })).toBeVisible();
		await page.getByRole("button", { name: "Ações da tela" }).click();
		await expect(page.getByRole("button", { exact: true, name: "Endereços" })).toBeVisible();
		await page.screenshot({ path: `/tmp/zaimu-statement-actions-${width}.png` });
		await page.getByRole("button", { exact: true, name: "Endereços" }).click();
		const dialog = page.getByRole("dialog", { name: /Endereços de Phantom/ });
		await expect(dialog).toBeVisible();
		await expect(dialog.getByText("Sem busca automática nesta rede")).toBeHidden();
		const expandButtons = dialog.getByRole("button", { name: /^Expandir / });
		while (await expandButtons.count()) await expandButtons.first().click();
		await expect(dialog.getByText("Sem busca automática nesta rede")).toBeVisible();
		await page.screenshot({ path: `/tmp/zaimu-statement-addresses-${width}.png` });
		expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
			true,
		);
	});
}
