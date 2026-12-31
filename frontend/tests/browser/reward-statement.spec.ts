import { expect, type Page, test } from "@playwright/test";

const reward = {
	access: "OWNER",
	amount: "3.82",
	bookingCurrency: "BRL",
	createdAt: "2026-12-31T12:00:00.000Z",
	currency: "BRL",
	date: "2026-12-31",
	description: "Cashback - Novo Atacarejo",
	destinationAccountRewardsKind: "CASHBACK",
	destinationAccountType: "REWARDS",
	destinationFinancialAccountId: "nubank-rewards",
	destinationName: "Pontos / cashback",
	id: "cashback:card:purchase-1",
	ownerId: "owner",
	rewardKind: "CARD",
	source: "FINANCIAL_ACCOUNT",
	sourceName: "Pontos / cashback",
	type: "INCOME",
};

async function serveApi(page: Page) {
	await page.route(
		url => url.port === "55452" || !["127.0.0.1", "localhost"].includes(url.hostname),
		async route => {
			const request = route.request();
			const { pathname } = new URL(request.url());
			const headers = {
				"access-control-allow-credentials": "true",
				"access-control-allow-headers": "*, content-type, x-currency",
				"access-control-allow-methods": "*, PUT, DELETE, PATCH",
				"access-control-allow-origin": new URL(page.url()).origin,
			};
			if (request.method() === "OPTIONS") return route.fulfill({ headers, status: 204 });
			if (pathname.replace(/\/$/, "").endsWith("/transactions"))
				return route.fulfill({
					headers,
					json: {
						days: [
							{
								accountEndingBalances: [
									{
										amount: "545.00",
										currency: "BRL",
										financialAccountId: "nubank-rewards",
										networkId: null,
									},
								],
								date: "2026-12-31",
								endingBalance: 545,
								transactions: [reward],
							},
						],
						hasMore: false,
						nextCursor: null,
					},
				});
			if (pathname.replace(/\/$/, "").endsWith("/financial-account-yields"))
				return route.fulfill({
					headers,
					json: { accountNames: {}, hasMore: false, items: [], nextCursor: null },
				});
			return route.fulfill({ headers, json: [] });
		},
	);
}

for (const width of [1280, 390]) {
	test(`statement lists card cashback as a read-only entry at ${width}px`, async ({ page }) => {
		await page.setViewportSize({ height: 900, width });
		await serveApi(page);
		await page.goto("/tests/browser/fixtures/reward-statement.html");
		const dialog = page.getByRole("dialog", { name: /Extrato/ });
		await expect(dialog).toBeVisible();
		await expect(dialog.getByText("Cashback - Novo Atacarejo")).toBeVisible();
		await expect(dialog.getByText("R$ 3,82")).toBeVisible();
		await expect(dialog.getByRole("button", { exact: true, name: "Editar" })).toHaveCount(0);
		await expect(dialog.getByRole("button", { exact: true, name: "Excluir" })).toHaveCount(0);
		await expect(dialog.getByText("Nenhuma transação")).toHaveCount(0);
		expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
			true,
		);
		await page.screenshot({ path: `/tmp/zaimu-reward-statement-${width}.png` });
	});
}
