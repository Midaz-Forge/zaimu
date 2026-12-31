import { expect, type Page } from "@playwright/test";

/** Guest mode over the real IndexedDB with the network closed, so measurements depend on the app alone. */
export async function openGuestApp(page: Page, baseURL: string, guestId: string) {
	await page.routeWebSocket("**", socket => socket.close());
	await page.route("**/*", route => {
		const url = new URL(route.request().url());
		if (url.origin === baseURL) return route.continue();
		if (url.hostname === "ipapi.co") return route.fulfill({ json: { country_code: "BR" } });
		// Guest mode only needs the public startup reads of the API; everything else stays offline.
		if (url.pathname === "/yield-calendar")
			return route.fulfill({ json: { countries: [], coverage: [] } });
		if (url.pathname === "/currency-preferences")
			return route.fulfill({ json: { effectiveCurrency: "BRL", preferredCurrency: "BRL" } });
		return route.abort("blockedbyclient");
	});
	await page.addInitScript(
		id =>
			localStorage.setItem(
				"zaimu-auth",
				JSON.stringify({ state: { guestId: id, isGuestMode: true }, version: 0 }),
			),
		guestId,
	);
	await page.clock.setFixedTime(new Date("2026-10-04T12:00:00-03:00"));
}

/** One account with 360 transactions, two to three a day over ~150 days, newest at the fixed date. */
export async function seedTransactions(page: Page) {
	await page.goto("/preferences");
	await expect(page.getByRole("heading", { exact: true, name: "Preferências" })).toBeVisible({
		timeout: 60000,
	});
	await page.evaluate(async () => {
		const { dataService } = await import("/src/lib/dataService.ts");
		const account = await dataService.accounts.create({
			countryCode: "BR",
			institutionName: "Banco Perfil",
			name: "Conta perfil",
			type: "CHECKING",
			yieldCurrency: "BRL",
		});
		const start = new Date("2026-04-01T12:00:00-03:00").getTime();
		for (let index = 0; index < 360; index++) {
			const date = new Date(start + Math.floor(index / 2.4) * 86_400_000).toISOString().slice(0, 10);
			const income = index % 5 === 0;
			await dataService.transactions.create({
				amount: income ? 1500 + index : 20 + (index % 37),
				date,
				description: `${income ? "Entrada" : "Compra"} perfil ${index}`,
				destinationFinancialAccountId: income ? account.id : undefined,
				originFinancialAccountId: income ? undefined : account.id,
				type: income ? "INCOME" : "EXPENSE",
			} as never);
		}
	});
}

/** Navigates and waits until the screen has no loading placeholder and its entrance effects are over. */
export async function openSettled(page: Page, screen: string) {
	await page.goto(screen);
	await expect(page.locator("main").first()).toBeVisible({ timeout: 60000 });
	await expect(page.locator(".animate-pulse")).toHaveCount(0, { timeout: 60000 });
	await page.waitForTimeout(2500);
}
