import { expect, test } from "@playwright/test";

const SHOTS = process.env.CARD_TAX_RULES_SCREENSHOTS;

for (const width of [1280, 390])
	test(`the admin defines the name conciliated fees receive at ${width}px`, async ({ page }) => {
		await page.setViewportSize({ height: 1000, width });
		const rule = {
			code: "IOF_INTERNATIONAL",
			countryCode: "BR",
			createdAt: "2026-12-29T12:00:00.000Z",
			currency: "BRL",
			descriptionPattern: "\\biof\\b",
			descriptionPosition: "CONTAINS",
			exclusionPattern: null,
			exclusionPosition: "CONTAINS",
			feeName: "IOF" as string | null,
			id: "rule-br",
			isActive: true,
			name: "IOF de compra internacional",
			ratePercent: 3.5,
			updatedAt: "2026-12-29T12:00:00.000Z",
		};
		await page.route("**/*", route => {
			const request = route.request();
			const url = new URL(request.url());
			if (url.port !== "55452") return route.continue();
			if (url.pathname.endsWith("/admin/card-tax-rules/rule-br") && request.method() === "PUT") {
				Object.assign(rule, request.postDataJSON());
				return route.fulfill({ json: { id: rule.id } });
			}
			if (url.pathname.endsWith("/admin/card-tax-rules")) return route.fulfill({ json: [rule] });
			return route.fulfill({ json: [] });
		});
		const shot = async (name: string) => {
			if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}-${width}.png` });
		};
		await page.goto("/tests/browser/fixtures/card-tax-rules.html", { waitUntil: "domcontentloaded" });
		await expect(page.getByText("Taxa: IOF ·")).toBeVisible();
		await shot("list");

		const field = page.getByRole("textbox", { name: "Nome da taxa na compra" });
		await page.getByRole("button", { name: "Editar" }).click();
		await expect(field).toHaveValue("IOF");
		await field.scrollIntoViewIfNeeded();
		await shot("editor");
		await field.fill("IOF internacional");
		await page.getByRole("combobox", { name: "Posição do padrão da descrição" }).click();
		await page.getByRole("option", { name: "No começo" }).click();
		await page.getByRole("button", { name: "Salvar" }).click();
		await expect(page.getByText("Taxa: IOF internacional ·")).toBeVisible();
		expect(rule.feeName).toBe("IOF internacional");
		expect(rule.descriptionPosition).toBe("STARTS");

		// An emptied name goes back to the bank's description.
		await page.getByRole("button", { name: "Editar" }).click();
		await field.fill("");
		await page.getByRole("button", { name: "Salvar" }).click();
		await expect(page.getByText("Taxa: descrição do banco ·")).toBeVisible();
		expect(rule.feeName).toBeNull();
	});
