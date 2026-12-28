import { expect, type Page, test } from "@playwright/test";

const SHOTS = process.env.BANK_DETAILS_SCREENSHOTS;

async function open(page: Page, baseURL: string | undefined, query = "") {
	await page.route("**/*", route =>
		new URL(route.request().url()).origin === baseURL ? route.continue() : route.fulfill({ json: [] }),
	);
	await page.goto(`/tests/browser/fixtures/account-bank-details.html${query}`, {
		waitUntil: "domcontentloaded",
	});
}

for (const width of [1280, 390]) {
	const shot = async (page: Page, name: string) => {
		if (!SHOTS) return;
		await page.waitForTimeout(500);
		await page.screenshot({ path: `${SHOTS}/${name}-${width}.png` });
	};

	test(`asks for bank details only on checking accounts at ${width}px`, async ({ page, baseURL }) => {
		await page.setViewportSize({ height: 900, width });
		await open(page, baseURL);
		const branch = page.getByLabel("Agência");
		await expect(page.getByText("Dados bancários", { exact: true })).toBeVisible();
		await branch.scrollIntoViewIfNeeded();
		await expect(branch).toBeVisible();
		await shot(page, "checking");

		await page.getByRole("combobox").filter({ hasText: "Conta corrente" }).click();
		await page.getByRole("option", { name: "Poupança" }).click();
		await expect(page.getByText("Dados bancários", { exact: true })).toBeHidden();
		await expect(branch).toBeHidden();
		await shot(page, "savings");
	});
}

test("saving a savings account keeps the bank details filled by bank sync", async ({ page, baseURL }) => {
	await open(page, baseURL, "?edit");
	await expect(page.getByText("Dados bancários", { exact: true })).toBeHidden();
	await page.getByRole("button", { exact: true, name: "Salvar" }).click();
	const draft = () =>
		page.evaluate(
			() => (window as unknown as { submittedDraft?: Record<string, unknown> }).submittedDraft,
		);
	await expect.poll(draft).toMatchObject({ name: "Cofrinho" });
	const saved = await draft();
	expect(saved?.accountNumber).toBeUndefined();
	expect(saved?.branchCode).toBeUndefined();
});
