import { expect, test } from "@playwright/test";

const user = {
	createdAt: "2026-01-01T00:00:00.000Z",
	email: "ana@example.com",
	emailVerified: true,
	id: "existing-user",
	name: "Ana",
	updatedAt: "2026-01-01T00:00:00.000Z",
};

for (const [name, viewport] of Object.entries({
	desktop: { height: 900, width: 1280 },
	mobile: { height: 844, width: 390 },
}))
	for (const guest of [true, false])
		test(`${name} ${guest ? "guest" : "user"} reaches preferences and signs out from the more page`, async ({
			page,
			baseURL,
		}, testInfo) => {
			let signedOut = false;
			await page.setViewportSize(viewport);
			await page.routeWebSocket("**", socket => socket.close());
			await page.route("**/*", route => {
				const url = new URL(route.request().url());
				if (url.origin === baseURL) return route.continue();
				const headers = {
					"access-control-allow-credentials": "true",
					"access-control-allow-headers":
						"content-type,x-currency,x-zaimu-view,x-currency-initialize",
					"access-control-allow-methods": "GET,POST,PATCH",
					"access-control-allow-origin": baseURL!,
				};
				if (route.request().method() === "OPTIONS") return route.fulfill({ headers, status: 204 });
				let data: unknown = [];
				if (url.pathname.endsWith("/get-session"))
					data = guest || signedOut ? null : { session: { id: "s" }, user };
				else if (url.pathname.endsWith("/sign-out")) {
					signedOut = true;
					data = { success: true };
				} else if (url.pathname.startsWith("/bank-sync"))
					data = { connections: [], country: "BR", providers: [] };
				else if (url.pathname === "/yield-calendar") data = { countries: [], coverage: [] };
				return route.fulfill({ headers, json: data });
			});
			if (guest)
				await page.addInitScript(() => {
					if (sessionStorage.getItem("seeded")) return;
					sessionStorage.setItem("seeded", "1");
					localStorage.setItem(
						"zaimu-auth",
						JSON.stringify({ state: { guestId: "guest_more", isGuestMode: true }, version: 0 }),
					);
				});
			await page.goto(`${baseURL}/more`);
			const main = page.getByRole("main").filter({ visible: true });
			const signOut = main.getByRole("button", {
				exact: true,
				name: guest ? "Sair do modo convidado" : "Sair",
			});
			await expect(signOut).toBeVisible();
			await expect(page.getByRole("link", { exact: true, name: "Ajustes" })).toHaveCount(0);
			await signOut.scrollIntoViewIfNeeded();
			await page.waitForTimeout(800);
			await page.screenshot({ path: testInfo.outputPath("more.png") });

			await main.getByRole("link", { name: /^Preferências/ }).click();
			await expect(page).toHaveURL(`${baseURL}/preferences`);
			await expect(page.getByRole("heading", { exact: true, name: "Preferências" })).toBeVisible();
			await page.screenshot({ path: testInfo.outputPath("preferences.png") });
			await page.goBack();
			await expect(page).toHaveURL(`${baseURL}/more`);

			await signOut.click();
			await expect(page).toHaveURL(/\/auth/);
		});
