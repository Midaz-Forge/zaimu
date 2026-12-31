import { expect, type Page, test } from "@playwright/test";

const saved: { body: unknown; method: string; path: string }[] = [];

async function serveApi(page: Page) {
	saved.length = 0;
	const profiles: Record<string, unknown>[] = [];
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
				if (path.endsWith("/yield-profiles")) {
					const profile = { id: "turbo", ...body };
					profiles.push(profile);
					return route.fulfill({ headers, json: profile });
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
			if (path.endsWith("/yield-profiles")) return route.fulfill({ headers, json: profiles });
			if (path.endsWith("/financial-accounts/pig/profiles"))
				return route.fulfill({
					headers,
					json: {
						history: [],
						profiles: [
							{ id: "default", isDefault: true, kind: "DEFAULT", name: "Padrão" },
							...profiles.map(profile => ({
								id: profile.id,
								isDefault: false,
								kind: "PERSONAL",
								name: profile.name,
							})),
						],
					},
				});
			return route.fulfill({ headers, json: [] });
		},
	);
}

async function createTurbo(page: Page) {
	await page.getByRole("button", { name: "Novo perfil" }).click();
	const dialog = page.getByRole("dialog", { name: "Novo perfil de conta" });
	await dialog.getByLabel("Nome do perfil").fill("Cofrinho Turbinado");
	await dialog.getByText("Selecione indicador").click();
	await page.getByRole("option", { name: "CDI" }).click();
	const percentage = dialog.getByLabel("Percentual da referência");
	await percentage.click();
	for (let index = 0; index < 6; index++) await percentage.press("Backspace");
	await percentage.pressSequentially("12100");
	return dialog;
}

for (const width of [1280, 390]) {
	test(`a new account starts with a profile created in the form at ${width}px`, async ({ page }) => {
		await page.setViewportSize({ height: 900, width });
		await serveApi(page);
		await page.goto("/tests/browser/fixtures/account-profiles.html");
		const dialog = await createTurbo(page);
		await page.screenshot({ path: `/tmp/zaimu-account-profile-new-${width}.png` });
		await dialog.getByRole("button", { name: "Salvar" }).click();
		await expect(dialog).toBeHidden();
		// Saving the nested form must not submit the account behind it.
		expect(await page.evaluate(() => "submittedAccount" in window)).toBe(false);
		await expect(page.getByText("Cofrinho Turbinado (121% do CDI)")).toBeVisible();
		await page.screenshot({ path: `/tmp/zaimu-account-profile-create-${width}.png` });
		await page.getByRole("button", { exact: true, name: "Salvar" }).click();
		await expect
			.poll(() =>
				page.evaluate(() => (window as unknown as { submittedAccount?: unknown }).submittedAccount),
			)
			.toMatchObject({ accountProfileId: "turbo", institutionId: "picpay" });
		expect(saved).toMatchObject([
			{
				body: {
					institutionId: "picpay",
					name: "Cofrinho Turbinado",
					yieldReferencePercentage: 121,
					yieldReferenceType: "CDI",
				},
				method: "POST",
			},
		]);
	});

	test(`periods use a profile created in the same dialog at ${width}px`, async ({ page }) => {
		await page.setViewportSize({ height: 900, width });
		await serveApi(page);
		await page.goto("/tests/browser/fixtures/account-profiles.html?screen=timeline");
		await expect(page.getByRole("button", { name: "Adicionar período" })).toBeDisabled();
		await page.screenshot({ path: `/tmp/zaimu-account-profile-empty-${width}.png` });
		const dialog = await createTurbo(page);
		await dialog.getByRole("button", { name: "Salvar" }).click();
		await expect(dialog).toBeHidden();
		await page.getByRole("button", { name: "Adicionar período" }).click();
		await page.screenshot({ path: `/tmp/zaimu-account-profile-periods-${width}.png` });
		await page.getByRole("button", { exact: true, name: "Salvar" }).click();
		await expect
			.poll(() => saved.at(-1))
			.toMatchObject({
				body: { periods: [{ profileId: "turbo" }] },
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
