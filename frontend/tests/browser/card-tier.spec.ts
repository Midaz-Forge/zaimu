import { expect, test } from "@playwright/test";

for (const width of [1280, 390])
	test(`editing a card offers the institution's tiers at ${width}px`, async ({ page, baseURL }) => {
		await page.setViewportSize({ height: 1000, width });
		await page.route("**/*", route =>
			new URL(route.request().url()).origin === baseURL
				? route.continue()
				: route.fulfill({ json: [] }),
		);
		await page.goto("/tests/browser/fixtures/card-tier.html", { waitUntil: "domcontentloaded" });
		const tier = page.getByRole("combobox", { name: "Nível do cartão" });
		await expect(tier).toBeVisible({ timeout: 20000 });
		await tier.click();
		await page.getByRole("option", { name: "Platinum" }).click();
		await expect(tier).toContainText("Platinum");
		await page.screenshot({ path: `/tmp/zaimu-card-tier-${width}.png` });
		await page.getByRole("button", { exact: true, name: "Salvar" }).click();
		await expect
			.poll(() =>
				page.evaluate(
					() =>
						(window as unknown as { submittedDraft?: { creditCard?: { cardTier?: string } } })
							.submittedDraft?.creditCard?.cardTier,
				),
			)
			.toBe("Platinum");
	});
