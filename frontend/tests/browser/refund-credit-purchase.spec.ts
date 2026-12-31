import { expect, test } from "@playwright/test";

const book = {
	card: {
		currency: "BRL",
		dueDay: 20,
		id: "card",
		ignoreStatementsBefore: null,
		installmentRemainderOnFirst: false,
		institutionId: "bank",
		laterStatementRefundPolicy: "KEEP_INSTALLMENTS",
		sameStatementRefundPolicy: null,
		statementDay: 10,
		userId: "user",
	},
	charges: [],
	installments: [
		{
			amountCents: 10000,
			hasImportedAmount: false,
			id: "installment-1",
			number: 1,
			occurrenceDate: "2025-12-01",
			purchaseId: "purchase",
			settledByPurchaseId: null,
			statementId: "december",
		},
		{
			amountCents: 10000,
			hasImportedAmount: false,
			id: "installment-2",
			number: 2,
			occurrenceDate: "2026-01-01",
			purchaseId: "purchase",
			settledByPurchaseId: null,
			statementId: "january",
		},
		{
			amountCents: 10000,
			hasImportedAmount: false,
			id: "installment-3",
			number: 3,
			occurrenceDate: "2026-02-01",
			purchaseId: "purchase",
			settledByPurchaseId: null,
			statementId: "february",
		},
	],
	payments: [],
	purchases: [
		{
			bookingCurrency: "BRL",
			creditCardId: "card",
			description: "Loja",
			id: "purchase",
			installmentAmountsCents: [10000, 10000, 10000],
			purchaseDate: "2025-12-01",
			totalAmountCents: 30000,
		},
	],
	refunds: [],
	statements: [
		{
			creditCardId: "card",
			dueDate: "2025-12-20",
			id: "december",
			isFullySynced: false,
			isPaid: false,
			paidAmount: 0,
			statementDate: "2025-12-10",
			totalAmount: 100,
		},
		{
			creditCardId: "card",
			dueDate: "2026-01-20",
			id: "january",
			isFullySynced: false,
			isPaid: false,
			paidAmount: 0,
			statementDate: "2026-01-10",
			totalAmount: 100,
		},
		{
			creditCardId: "card",
			dueDate: "2026-02-20",
			id: "february",
			isFullySynced: false,
			isPaid: false,
			paidAmount: 0,
			statementDate: "2026-02-10",
			totalAmount: 100,
		},
	],
};

for (const width of [1280, 390]) {
	test(`an institution refund rule hides the refund mode select at ${width}px`, async ({
		baseURL,
		page,
	}) => {
		await page.setViewportSize({ height: 900, width });
		await page.route("**/*", route => {
			const url = new URL(route.request().url());
			if (url.origin === baseURL) return route.continue();
			if (url.pathname.endsWith("/credit-cards/card/book")) return route.fulfill({ json: book });
			return route.fulfill({ json: [] });
		});
		await page.goto("/tests/browser/fixtures/refund-credit-purchase.html", {
			waitUntil: "domcontentloaded",
		});
		const dialog = page.getByRole("dialog", { name: "Registrar reembolso" });
		await expect(dialog.getByText("Regra da instituição para este reembolso.")).toBeVisible();
		await expect(dialog.getByRole("combobox", { exact: true, name: "Forma do reembolso" })).toHaveCount(
			0,
		);
		await page.waitForTimeout(400);
		await page.screenshot({ path: `/tmp/zaimu-refund-mode-rule-${width}.png` });
	});
}

for (const width of [1280, 390]) {
	test(`without an institution rule the refund starts from the default and stays editable at ${width}px`, async ({
		baseURL,
		page,
	}) => {
		await page.clock.setFixedTime(new Date("2025-12-05T12:00:00Z"));
		await page.setViewportSize({ height: 900, width });
		await page.route("**/*", route => {
			const url = new URL(route.request().url());
			if (url.origin === baseURL) return route.continue();
			if (url.pathname.endsWith("/credit-cards/card/book")) return route.fulfill({ json: book });
			return route.fulfill({ json: [] });
		});
		await page.goto("/tests/browser/fixtures/refund-credit-purchase.html?untouched", {
			waitUntil: "domcontentloaded",
		});
		const dialog = page.getByRole("dialog", { name: "Registrar reembolso" });
		const mode = dialog.getByRole("combobox", { exact: true, name: "Forma do reembolso" });
		await expect(mode).toContainText("Cancelar parcelas");
		await expect(dialog.getByText("Regra da instituição para este reembolso.")).toHaveCount(0);
		await page.waitForTimeout(400);
		await page.screenshot({ path: `/tmp/zaimu-refund-mode-default-${width}.png` });
		await mode.click();
		await page.getByRole("option", { name: "Crédito na fatura" }).click();
		await expect(mode).toContainText("Crédito na fatura");
	});
}
