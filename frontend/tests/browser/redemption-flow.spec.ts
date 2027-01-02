import { expect, type Page, test } from "@playwright/test";

const SHOTS = process.env.REDEMPTION_SCREENSHOTS;

async function open(page: Page, baseURL: string | undefined) {
	const created: Record<string, unknown>[] = [];
	const programs: Record<string, unknown>[] = [];
	await page.route("**/*", async route => {
		const request = route.request();
		if (new URL(request.url()).origin === baseURL) return route.continue();
		const path = new URL(request.url()).pathname.replace(/\/$/, "");
		if (request.method() === "POST" && path === "/rewards-programs") {
			const body = request.postDataJSON();
			programs.push(body);
			return route.fulfill({
				json: {
					id: "new-program",
					name: body.name,
					status: "SUGGESTED",
					type: body.type,
					userId: "user",
				},
			});
		}
		if (request.method() === "POST" && path === "/transactions") {
			const body = request.postDataJSON();
			created.push(body);
			return route.fulfill({
				json: {
					amount: body.amount,
					createdAt: "2026-01-02T00:00:00.000Z",
					date: body.date,
					id: "redemption-tx",
					type: body.type,
				},
			});
		}
		return route.fulfill({ json: [] });
	});
	await page.goto("/tests/browser/fixtures/redemption-flow.html", { waitUntil: "domcontentloaded" });
	return { created, programs };
}

for (const width of [1280, 390]) {
	test(`registers a bill redemption at ${width}px`, async ({ baseURL, page }) => {
		await page.setViewportSize({ height: 1000, width });
		const { created } = await open(page, baseURL);
		await page.getByRole("button", { name: /Resgate/ }).click();
		await expect(page.getByRole("combobox", { exact: true, name: "Conta de pontos" })).toContainText(
			"Pontos Inter",
		);
		await expect(page.getByRole("combobox", { exact: true, name: "Cartão pago" })).toContainText(
			"Cartão Inter",
		);
		await page.getByRole("textbox", { name: /Pontos gastos/ }).fill("1000");
		await page.getByRole("textbox", { name: "Valor abatido na fatura" }).fill("1000");
		if (SHOTS) {
			await page.waitForTimeout(400);
			await page.screenshot({ path: `${SHOTS}/redemption-bill-${width}.png` });
		}
		await page.getByRole("button", { name: "Registrar resgate" }).click();
		await expect.poll(() => created.length).toBe(1);
		expect(created[0]).toMatchObject({
			amount: "1000",
			originFinancialAccountId: "points",
			paymentAmount: "10",
			paymentCreditCardId: "card",
			redemption: { kind: "BILL_PAYMENT" },
			type: "EXPENSE",
		});
	});
}

test("registers external miles with a new program and optional reference value", async ({
	baseURL,
	page,
}) => {
	await page.setViewportSize({ height: 1000, width: 1280 });
	const { created, programs } = await open(page, baseURL);
	await page.getByRole("button", { name: /Resgate/ }).click();
	await page.getByRole("combobox", { exact: true, name: "Tipo de resgate" }).click();
	await page.getByRole("option", { name: "Milhas ou programa" }).click();
	await page.getByRole("textbox", { name: /Pontos gastos/ }).fill("10000");
	await page.getByRole("textbox", { name: "Unidades recebidas no programa" }).fill("18000");
	await page.getByRole("textbox", { name: "Nome do novo programa" }).fill("Smiles");
	await expect(page.getByRole("combobox", { exact: true, name: "Tipo do programa" })).toContainText(
		"Companhia aérea",
	);
	await page.getByRole("textbox", { name: /Valor de referência/ }).fill("40000");
	if (SHOTS) {
		await page.waitForTimeout(400);
		await page.screenshot({ path: `${SHOTS}/redemption-miles-1280.png` });
	}
	await page.getByRole("button", { name: "Registrar resgate" }).click();
	await expect.poll(() => created.length).toBe(1);
	expect(programs[0]).toEqual({ name: "Smiles", type: "AIRLINE" });
	expect(created[0]).toMatchObject({
		amount: "10000",
		originFinancialAccountId: "points",
		redemption: {
			kind: "MILES",
			programId: "new-program",
			receivedUnits: "18000",
			referenceAmount: "400.00",
			referenceCurrency: "BRL",
		},
		type: "EXPENSE",
	});
});
