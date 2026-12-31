import { expect, type Locator, test } from "@playwright/test";

/** Percentage fields take digits from the right: erase the prefilled ones, then type the new ones. */
async function typePercentage(field: Locator, digits: string) {
	await field.click();
	for (let index = 0; index < 6; index++) await field.press("Backspace");
	await field.pressSequentially(digits);
}

for (const width of [1280, 390]) {
	for (const editing of [false, true]) {
		test(`preserves dirty yield fields and replacement identity (${editing ? "existing" : "new"}) at ${width}px`, async ({
			page,
		}) => {
			await page.setViewportSize({ height: 1000, width });
			// The calendar opens on the current month and the prefill follows today.
			await page.clock.setFixedTime(new Date("2026-02-15T12:00:00"));
			await page.route("**/*", async route => {
				const url = new URL(route.request().url());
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
								yieldTaxRate: 15,
							},
						],
					});
				if (url.hostname !== "127.0.0.1") return route.fulfill({ json: [] });
				return route.continue();
			});
			await page.goto("/tests/browser/fixtures/yield-editor.html", { waitUntil: "domcontentloaded" });
			if (editing) await page.getByRole("button", { name: /01\/01\/2026/ }).click();
			const rate = page.getByRole("textbox", { exact: true, name: "Taxa fixa" });
			const taxRate = page.getByLabel("Alíquota fixa", { exact: true });
			await typePercentage(rate, "250");
			await typePercentage(taxRate, "1700");

			// Move the start back to 01/01/2025, keeping the period open-ended.
			const periodTrigger = page.getByText("Período de vigência").locator("..").getByRole("button");
			const calendar = page.getByRole("dialog", { name: "Selecionar período" });
			await periodTrigger.click();
			// An existing period opens on its own start month; a new one opens on the current month.
			for (let index = 0; index < (editing ? 12 : 13); index++)
				await calendar.getByRole("button", { name: "Mês anterior" }).click();
			await expect(calendar.getByText("Janeiro 2025")).toBeVisible();
			await calendar.getByRole("button", { exact: true, name: "1 de Janeiro" }).click();
			await calendar.getByRole("button", { name: "Aplicar" }).click();
			await expect(calendar).toBeHidden();

			await expect(rate).toHaveValue("2,50%");
			await expect(taxRate).toHaveValue("17,00%");
			await expect(page.getByRole("button", { name: /01\/01\/2026/ })).toHaveAttribute(
				"aria-pressed",
				String(editing),
			);
			await page.screenshot({ fullPage: true, path: `/tmp/zaimu-yield-editor-${width}.png` });

			// Give the period an end and no start.
			await periodTrigger.click();
			await calendar.getByRole("button", { name: "Remover início" }).click();
			await expect(calendar.getByRole("button", { name: "Aplicar" })).toBeDisabled();
			await calendar.getByRole("button", { name: /^Fim/ }).click();
			for (let index = 0; index < 13; index++)
				await calendar.getByRole("button", { name: "Próximo mês" }).click();
			await calendar.getByRole("button", { exact: true, name: "20 de Fevereiro" }).click();
			await expect(calendar.getByText("Até 20 fev 2026")).toBeVisible();
			// The panel fits sideways: neither the start side nor the next month falls off a phone screen.
			await expect(calendar.getByRole("button", { name: /^Início/ })).toBeInViewport({ ratio: 1 });
			await expect(calendar.getByRole("button", { name: "Próximo mês" })).toBeInViewport({ ratio: 1 });
			await expect(calendar.getByRole("button", { name: "Aplicar" })).toBeInViewport({ ratio: 1 });
			await page.screenshot({
				path: `/tmp/zaimu-yield-period-${width}-${editing ? "existing" : "new"}.png`,
			});
			await calendar.getByRole("button", { name: "Aplicar" }).click();
			await expect(periodTrigger).toContainText("Até 20/02/2026");
			await page.getByRole("button", { exact: true, name: "Salvar" }).click();
			await expect
				.poll(() =>
					page.evaluate(() => (window as unknown as { submittedDrafts?: unknown }).submittedDrafts),
				)
				.toMatchObject([
					{
						policy: {
							// The open start is stored as the first day of the epoch.
							effectiveUntil: "2026-02-20",
							replacesEffectiveDate: editing ? "2026-01-01" : undefined,
							requestedEffectiveDate: "1970-01-01",
							rules: [{ yieldFixedRate: 2.5 }],
							yieldTaxRate: 17,
						},
						profileId: "standard",
					},
				]);
		});
	}
}
