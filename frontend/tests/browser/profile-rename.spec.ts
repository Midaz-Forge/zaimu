import { expect, test } from "@playwright/test";

const SHOTS = process.env.PROFILE_RENAME_SCREENSHOTS;

for (const width of [1280, 390])
	test(`renames an institution profile at ${width}px`, async ({ page }) => {
		await page.setViewportSize({ height: 900, width });
		const bodies: unknown[] = [];
		await page.route("**/*", route => {
			const request = route.request();
			const url = new URL(request.url());
			if (url.pathname.endsWith("/fixture/profiles"))
				return route.fulfill({
					json: [
						{ creditCardRules: null, id: "standard", isDefault: true, name: "Padrão" },
						{ creditCardRules: null, id: "plus", isDefault: false, name: "Mais" },
						{ creditCardRules: null, id: "black", isDefault: false, name: "Black" },
					],
				});
			if (request.method() !== "GET" && request.method() !== "OPTIONS" && request.postData())
				bodies.push(request.postDataJSON());
			if (url.port === "55452") return route.fulfill({ json: [] });
			return route.continue();
		});
		const shot = async (name: string) => {
			if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}-${width}.png` });
		};
		await page.goto("/tests/browser/fixtures/profile-rename.html", { waitUntil: "domcontentloaded" });
		await page.getByRole("heading", { exact: true, name: "Perfis" }).click();
		await page.getByRole("button", { name: "Configurar" }).first().click();
		const dialog = page.getByRole("dialog", { name: "Perfil Mais" });
		const name = dialog.getByRole("textbox", { name: /Nome do perfil/ });
		await expect(name).toHaveValue("Mais");
		await shot("open");
		await name.fill("black");
		await dialog.getByRole("button", { name: "Salvar" }).click();
		await expect(dialog.getByText("Já existe um perfil com esse nome.")).toBeVisible();
		await shot("duplicate");
		await name.fill("Meli+");
		await dialog.getByRole("button", { name: "Salvar" }).click();
		await expect(dialog).toBeHidden();
		await expect(page.getByRole("heading", { name: "Meli+" })).toBeVisible();
		await shot("renamed");
		await page.getByRole("button", { exact: true, name: "Salvar" }).click();
		await expect.poll(() => bodies).toContainEqual({ profiles: [{ id: "plus", name: "Meli+" }] });

		await page.goto("/tests/browser/fixtures/profile-rename.html?review", {
			waitUntil: "domcontentloaded",
		});
		await expect(page.getByText("Nome alterado")).toBeVisible();
		await expect(page.getByText("Mais", { exact: true })).toBeVisible();
		await shot("review");
	});
