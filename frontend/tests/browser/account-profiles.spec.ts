import { expect, type Page, test } from "@playwright/test";

const saved: { body: unknown; method: string; path: string }[] = [];

const rates = {
	yieldFixedRate: null,
	yieldPeriod: null,
	yieldReferencePercentage: 121,
	yieldReferenceType: "CDI",
	yieldTaxIds: [],
	yieldTaxModes: null,
	yieldTaxRate: null,
};

async function serveApi(page: Page) {
	saved.length = 0;
	const proposals: Record<string, unknown>[] = [];
	const profiles = [
		{
			id: "generic",
			institutionId: null,
			name: "Poupança Plus",
			version: 1,
			...rates,
			yieldReferencePercentage: 110,
		},
		{ id: "turbo", institutionId: "picpay", name: "Cofrinho Turbinado", version: 1, ...rates },
	];
	await page.route(
		url => url.port === "55452" || !["127.0.0.1", "localhost"].includes(url.hostname),
		async route => {
			const request = route.request();
			const path = new URL(request.url()).pathname;
			const headers = {
				"access-control-allow-credentials": "true",
				"access-control-allow-headers": "*, content-type, x-currency",
				"access-control-allow-methods": "*, PUT, DELETE, PATCH",
				"access-control-allow-origin": new URL(page.url()).origin,
			};
			if (request.method() === "OPTIONS") return route.fulfill({ headers, status: 204 });
			if (["POST", "PUT"].includes(request.method())) {
				const body = request.postDataJSON();
				saved.push({ body, method: request.method(), path });
				if (path.endsWith("/yield-profile-proposals")) {
					const proposal = {
						createdAt: "2026-01-01T00:00:00.000Z",
						id: "proposal",
						kind: body.kind,
						payload: body,
						reason: null,
						reviewedAt: null,
						status: "PENDING",
						yieldProfileId: body.yieldProfileId ?? null,
					};
					proposals.push(proposal);
					return route.fulfill({ headers, json: { id: proposal.id, status: "PENDING" } });
				}
				return route.fulfill({ headers, json: { success: true } });
			}
			if (path.replace(/\/$/, "").endsWith("/transactions"))
				return route.fulfill({
					headers,
					json: { days: [], hasMore: false, nextCursor: null },
				});
			if (path.endsWith("/financial-institutions/picpay/profiles"))
				return route.fulfill({
					headers,
					json: [
						{ id: "standard", institutionId: "picpay", isDefault: true, name: "Padrão" },
						{ id: "epic", institutionId: "picpay", isDefault: false, name: "Epic" },
					],
				});
			if (path.endsWith("/financial-accounts/yield-profile-proposals"))
				return route.fulfill({ headers, json: proposals });
			if (path.endsWith("/financial-accounts/yield-profiles"))
				return route.fulfill({ headers, json: profiles });
			if (path.endsWith("/financial-accounts/pig/profiles"))
				return route.fulfill({
					headers,
					json: {
						history: [],
						profiles: [
							{ id: "default", isDefault: true, kind: "DEFAULT", name: "Padrão" },
							{ id: "epic", isDefault: false, kind: "INSTITUTION", name: "Epic" },
							...profiles
								.filter(
									profile =>
										profile.institutionId === null || profile.institutionId === "picpay",
								)
								.map(profile => ({
									id: profile.id,
									isDefault: false,
									kind: "YIELD",
									name: profile.name,
								})),
						],
					},
				});
			return route.fulfill({ headers, json: [] });
		},
	);
}

async function suggestProfile(page: Page, name: string) {
	await page.getByRole("button", { name: "Sugerir perfil" }).click();
	const dialog = page.getByRole("dialog", { name: "Sugerir perfil de conta" });
	await dialog.getByLabel("Nome do perfil").fill(name);
	const percentage = dialog.getByLabel("Percentual da referência");
	await percentage.click();
	for (let index = 0; index < 6; index++) await percentage.press("Backspace");
	await percentage.pressSequentially("11200");
	return dialog;
}

for (const width of [1280, 390]) {
	test(`a new account starts with a catalog profile and suggests another at ${width}px`, async ({
		page,
	}) => {
		await page.setViewportSize({ height: 900, width });
		await serveApi(page);
		await page.goto("/tests/browser/fixtures/account-profiles.html");
		await page.getByRole("combobox", { name: "Perfil da conta" }).click();
		await page.getByRole("option", { name: "Cofrinho Turbinado (121% do CDI)" }).click();
		await page.screenshot({ path: `/tmp/zaimu-account-profile-new-${width}.png` });
		const dialog = await suggestProfile(page, "Cofrinho Plus");
		await page.screenshot({ path: `/tmp/zaimu-account-profile-suggestion-${width}.png` });
		await dialog.getByRole("button", { name: "Enviar sugestão" }).click();
		await expect(dialog).toBeHidden();
		// Submitting the nested suggestion must not submit the account behind it.
		expect(await page.evaluate(() => "submittedAccount" in window)).toBe(false);
		expect(saved).toMatchObject([
			{
				body: {
					institutionId: "picpay",
					kind: "CREATE",
					name: "Cofrinho Plus",
					yieldReferencePercentage: 112,
					yieldReferenceType: "CDI",
				},
				method: "POST",
				path: expect.stringMatching(/\/financial-accounts\/yield-profile-proposals$/),
			},
		]);
		await page.getByRole("button", { exact: true, name: "Salvar" }).click();
		await expect
			.poll(() =>
				page.evaluate(() => (window as unknown as { submittedAccount?: unknown }).submittedAccount),
			)
			.toMatchObject({ accountProfileId: "turbo", institutionId: "picpay" });
	});

	test(`periods use a profile chosen in the timeline dialog at ${width}px`, async ({ page }) => {
		await page.setViewportSize({ height: 900, width });
		await serveApi(page);
		await page.goto("/tests/browser/fixtures/account-profiles.html?screen=timeline");
		await expect(page.getByText(/Sugira um perfil para um rendimento/)).toBeVisible();
		await page.screenshot({ path: `/tmp/zaimu-account-profile-empty-${width}.png` });
		const dialog = await suggestProfile(page, "Cofrinho Plus");
		await dialog.getByRole("button", { name: "Enviar sugestão" }).click();
		await expect(dialog).toBeHidden();
		await expect(page.getByText("Cofrinho Plus - Aguardando revisão")).toBeVisible();
		await page.getByRole("button", { name: "Adicionar período" }).click();
		await page.screenshot({ path: `/tmp/zaimu-account-profile-periods-${width}.png` });
		const periodCard = page
			.locator("div.rounded-xl.border.p-4")
			.filter({ has: page.getByText("Epic", { exact: true }) });
		await page.getByRole("button", { name: "De" }).click();
		await page.getByRole("button", { name: "Limpar seleção" }).click();
		await expect(periodCard.getByText(/^Desde o início -/)).toBeVisible();
		await page.mouse.move(0, 0);
		await page.screenshot({ path: `/tmp/zaimu-account-profile-from-beginning-${width}.png` });
		await page.getByRole("button", { exact: true, name: "Salvar" }).click();
		await expect
			.poll(() => saved.at(-1))
			.toMatchObject({
				body: { periods: [{ profileId: "epic", startDate: null }] },
				method: "PUT",
				path: expect.stringMatching(/\/financial-accounts\/pig\/profile-periods$/),
			});
	});
}

test("the card names the profile in force and opens its periods", async ({ page }) => {
	await serveApi(page);
	await page.goto("/tests/browser/fixtures/account-profiles.html?screen=card");
	await expect(page.getByText("Cofrinho Turbinado")).toBeVisible();
	await page.getByRole("button", { name: /Mais ações/ }).click();
	await page.screenshot({ path: "/tmp/zaimu-account-profile-card.png" });
	await page.getByRole("button", { name: "Perfil da conta" }).click();
	await expect(page.getByRole("dialog", { name: /Perfil de/ })).toBeVisible();
	await page.getByRole("button", { name: "Cancelar" }).click();
	await page.getByRole("button", { name: "Editar Cofrinho" }).click();
	await expect(page.getByText(/está em vigor/)).toBeVisible();
	await page.getByText(/está em vigor/).scrollIntoViewIfNeeded();
	await page.screenshot({ path: "/tmp/zaimu-account-profile-edit.png" });
});

test("the statement actions open the account profile", async ({ page }) => {
	await serveApi(page);
	await page.goto("/tests/browser/fixtures/account-profiles.html?screen=card");
	await page.addStyleTag({
		content: "*, *::before, *::after { animation: none !important; transition: none !important; }",
	});
	await page.getByRole("button", { name: /^Extrato/ }).click();
	await expect(page.getByRole("dialog", { name: /Extrato · Cofrinho/ })).toBeVisible();
	await page.getByRole("button", { name: "Ações da tela" }).click();
	await page.getByRole("button", { name: "Perfil da conta" }).click();
	await expect(page.getByRole("dialog", { name: /Perfil de Cofrinho/ })).toBeVisible();
});
