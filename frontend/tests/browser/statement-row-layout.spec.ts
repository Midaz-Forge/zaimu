import { expect, test } from "@playwright/test";

for (const viewport of [
	{ height: 900, width: 1280 },
	{ height: 844, width: 390 },
]) {
	test(`statement row keeps the title readable beside long fee details at ${viewport.width}px`, async ({
		page,
		baseURL,
	}) => {
		await page.setViewportSize(viewport);
		await page.route("**/*", route =>
			new URL(route.request().url()).origin === baseURL ? route.continue() : route.abort(),
		);
		await page.goto("/tests/browser/fixtures/statement-row-layout.html");
		await page.evaluate(() => document.fonts.ready);
		const failures = await page.evaluate(() => {
			const errors: string[] = [];
			const rows = [...document.querySelectorAll<HTMLElement>("div.grid")].filter(row =>
				row.querySelector("p.font-semibold"),
			);
			if (rows.length !== 6) errors.push(`Expected 6 statement rows, found ${rows.length}`);
			const purchase = rows.find(row => row.textContent?.includes("Stary Pte. Ltd."));
			if (!purchase?.textContent?.includes("IOF: R$"))
				errors.push("Foreign purchase IOF must be shown in the card currency");
			if (purchase?.textContent?.includes("IOF: $"))
				errors.push("Foreign purchase IOF must not use the purchase currency");
			for (const row of rows) {
				const title = row.querySelector<HTMLElement>("p.font-semibold");
				if (!title) {
					errors.push("Missing row title");
					continue;
				}
				const width = title.getBoundingClientRect().width;
				if (width < 80) errors.push(`${title.textContent}: title squeezed to ${width}px`);
				const lineHeight = Number.parseFloat(getComputedStyle(title).lineHeight);
				if (title.getBoundingClientRect().height > lineHeight * 2 + 1)
					errors.push(`${title.textContent}: title exceeds two lines`);
				for (const text of row.querySelectorAll<HTMLElement>("p")) {
					if (text.scrollWidth > text.clientWidth + 1)
						errors.push(`${text.textContent}: overflows its column`);
				}
			}
			if (document.documentElement.scrollWidth > innerWidth) errors.push("horizontal page overflow");
			return errors;
		});
		expect(failures).toEqual([]);
		await page.screenshot({
			fullPage: true,
			path: test.info().outputPath("statement-row-layout.png"),
		});
	});
}
