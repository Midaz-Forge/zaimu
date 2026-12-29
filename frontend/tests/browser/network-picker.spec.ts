import { expect, test } from "@playwright/test";

const SHOTS = process.env.NETWORK_PICKER_SCREENSHOTS;
const icon = "https://icons.test/network.svg";
const network = (id: string, name: string, extra: Record<string, unknown> = {}) => ({
	allowedAssetCodes: [],
	allowedDestinationIds: [],
	chainId: null,
	defaultAssetCodes: [],
	iconUrl: null,
	id,
	knownAssetCodes: [],
	name,
	nativeAssetCode: null,
	normalizedName: name.toLowerCase(),
	status: "APPROVED",
	userId: null,
	version: 1,
	...extra,
});
const networks = [
	network("avalanche", "Avalanche", { chainId: "43114", iconUrl: icon }),
	network("base", "Base", { chainId: "8453", iconUrl: icon, knownAssetCodes: ["ETH"] }),
	network("ethereum", "Ethereum", {
		chainId: "1",
		defaultAssetCodes: ["ETH"],
		iconUrl: icon,
		knownAssetCodes: ["ETH"],
	}),
	network("henesys", "Henesys", {
		allowedAssetCodes: ["NXPC"],
		allowedDestinationIds: ["avalanche"],
		chainId: "68414",
		iconUrl: icon,
	}),
	...Array.from({ length: 150 }, (_, index) => network(`other-${index}`, `Rede ${1000 + index}`)),
];

for (const width of [1280, 390])
	test(`suggests known networks without hiding the others, except by admin rule, at ${width}px`, async ({
		page,
	}) => {
		await page.setViewportSize({ height: 900, width });
		const sent: unknown[] = [];
		await page.route("**/*", route => {
			const request = route.request();
			const url = new URL(request.url());
			if (url.hostname === "icons.test")
				return route.fulfill({
					body: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10" fill="#627eea"/></svg>`,
					contentType: "image/svg+xml",
				});
			if (url.port !== "55452") return route.continue();
			if (request.method() === "PATCH") {
				sent.push(request.postDataJSON());
				return route.fulfill({ json: { id: "p", networkId: "henesys", status: "APPROVED" } });
			}
			return route.fulfill({ json: url.pathname.includes("crypto-networks") ? networks : [] });
		});
		const shot = async (name: string) => {
			if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}-${width}.png` });
		};
		await page.goto("/tests/browser/fixtures/network-picker.html", { waitUntil: "domcontentloaded" });
		// The asset's default network is preselected without opening the picker.
		await expect(page.getByRole("combobox", { name: "Rede de origem" })).toHaveText("Ethereum");
		await shot("default");

		await page.getByRole("combobox", { name: "Rede de origem" }).click();
		const options = page.getByRole("option");
		await expect(options).toHaveCount(100);
		await expect(options.nth(1)).toHaveText("Base");
		await expect(options.nth(2)).toHaveText("Ethereum");
		await expect(options.nth(3)).toHaveText("Avalanche");
		await expect(page.getByText("Redes conhecidas para ETH")).toBeVisible();
		await expect(page.getByText("Outras redes")).toBeVisible();
		await shot("picker");
		const search = page.getByRole("textbox", { name: "Buscar rede de origem" });
		await search.fill("henesys");
		await expect(options).toHaveText(["Sugerir nova rede"]);
		await search.fill("Rede 1149");
		await page.getByRole("option", { name: "Rede 1149" }).click();
		await expect(page.getByRole("combobox", { name: "Rede de origem" })).toHaveText("Rede 1149");

		await page.getByRole("combobox", { name: "Rede de destino" }).click();
		await expect(options).toHaveText(["Sugerir nova rede", "Henesys", "Avalanche"]);
		await page.getByRole("option", { name: "Avalanche" }).click();

		await page.getByRole("heading", { name: "Catálogo global" }).click();
		await expect(page.getByText("Aceita apenas NXPC · Transfere apenas para Avalanche")).toBeVisible();
		await expect(page.getByRole("article")).toHaveCount(50);
		await shot("catalog");
		await page.getByRole("button", { name: "Editar Henesys" }).click();
		const dialog = page.getByRole("dialog");
		await expect(dialog.getByRole("combobox", { name: "Ativos permitidos" })).toHaveText("NXPC");
		await dialog.evaluate(element =>
			Promise.all(element.getAnimations({ subtree: true }).map(animation => animation.finished)),
		);
		await shot("dialog");
		await dialog.getByRole("combobox", { name: "Destinos de transferência permitidos" }).click();
		await expect(page.getByText("Selecionados")).toBeVisible();
		await shot("dialog-destinations");
		await page.getByRole("option", { name: "Base" }).click();
		await page.keyboard.press("Escape");
		await dialog.getByRole("button", { name: "Salvar" }).click();
		await expect
			.poll(() => sent)
			.toEqual([
				{
					allowedAssetCodes: ["NXPC"],
					allowedDestinationIds: ["avalanche", "base"],
					name: "Henesys",
				},
			]);
	});
