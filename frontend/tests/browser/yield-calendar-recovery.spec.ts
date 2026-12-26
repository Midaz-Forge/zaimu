import { expect, test } from "@playwright/test";

const user = {
	createdAt: "2026-01-01T00:00:00.000Z",
	email: "ana@example.com",
	emailVerified: true,
	id: "existing-user",
	name: "Ana",
	updatedAt: "2026-01-01T00:00:00.000Z",
};

for (const failure of ["unauthorized", "server error", "network"] as const)
	test(`first login on a new device opens the app and recovers from a calendar ${failure}`, async ({
		page,
		baseURL,
	}) => {
		test.setTimeout(60_000);
		let failing = true;
		let attempts = 0;
		await page.routeWebSocket("**", socket => socket.close());
		await page.route("**/*", async route => {
			const url = new URL(route.request().url());
			if (url.origin === baseURL) return route.continue();
			const headers = {
				"access-control-allow-credentials": "true",
				"access-control-allow-headers": "content-type,x-currency,x-zaimu-view,x-currency-initialize",
				"access-control-allow-methods": "GET,POST,PATCH",
				"access-control-allow-origin": baseURL!,
			};
			if (route.request().method() === "OPTIONS") return route.fulfill({ headers, status: 204 });
			let data: unknown = [];
			let status = 200;
			if (url.pathname.endsWith("/get-session")) data = { session: { id: "s" }, user };
			else if (url.pathname.startsWith("/bank-sync"))
				data = { connections: [], country: "BR", providers: [] };
			else if (url.pathname === "/yield-calendar") {
				attempts++;
				if (failing && failure === "network") return route.abort();
				if (failing) status = failure === "unauthorized" ? 401 : 500;
				data = failing
					? { error: "failure" }
					: {
							countries: [{ code: "BR", currencies: ["BRL"], holidays: [], name: "Brasil" }],
							coverage: [],
						};
			}
			return route.fulfill({ contentType: "application/json", headers, json: data, status });
		});
		await page.goto(`${baseURL}/settings/preferences`);
		await expect(page.getByText("Moeda padrão", { exact: true }).first()).toBeVisible({
			timeout: 30_000,
		});
		await expect.poll(() => attempts, { timeout: 15_000 }).toBeGreaterThan(1);
		await expect(page.getByText("Não foi possível carregar o calendário")).toHaveCount(0);
		await expect(page.getByText("Moeda padrão", { exact: true }).first()).toBeVisible({
			timeout: 30_000,
		});
		failing = false;
		await expect
			.poll(() => page.evaluate(() => localStorage.getItem("zaimu-yield-calendar-v1")), {
				timeout: 20_000,
			})
			.toContain('"BR"');
	});
