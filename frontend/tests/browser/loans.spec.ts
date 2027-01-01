import { expect, type Page, test } from "@playwright/test";
import {
	applyLoanSimulation,
	createLoanContract,
	loanContractSummary,
	outstandingLoanSchedule,
	recordLoanPayment,
	simulateLoanOperation,
} from "@zaimu/finance/loan-contract";

const SHOTS = process.env.LOANS_SCREENSHOTS;
const loan = (id: string, lender: string, paidInstallments: number) => ({
	amortization: "PRICE",
	currency: "BRL",
	dueDay: 10,
	firstDueDate: "2026-03-10",
	id,
	installmentAmount: 100,
	institutionId: id,
	interestRate: 0.018,
	lender,
	paidInstallments,
	principalAmount: 1000,
	remainingInstallments: 12 - paidInstallments,
	remainingPrincipal: (12 - paidInstallments) * 75,
	remainingTotal: (12 - paidInstallments) * 100,
	startDate: "2026-02-10",
	totalInstallments: 12,
	totalPaid: paidInstallments * 100,
	userId: "owner",
});

test("Settled loans stay in their own collapsible section, without filters", async ({
	page,
	baseURL,
}, info) => {
	const errors: string[] = [];
	page.on("pageerror", error => errors.push(error.message));
	let loans = [
		loan("active", "Banco ativo", 2),
		loan("settled-b", "Banco quitado B", 12),
		loan("settled-a", "Banco quitado A", 12),
	];
	await page.routeWebSocket("**", socket => socket.close());
	await page.route("**/*", async route => {
		const request = route.request();
		const url = new URL(request.url());
		const path = url.pathname.replace(/^\/api(?=\/)/, "").replace(/(?<=.)\/$/, "");
		if (url.origin === baseURL) return route.continue();
		if (
			!["127.0.0.1", "localhost"].includes(url.hostname) &&
			!["fetch", "xhr"].includes(request.resourceType())
		)
			return route.abort();
		let data: unknown = [];
		if (path.includes("/auth/get-session"))
			data = {
				session: { expiresAt: "2099-01-01T00:00:00Z", id: "test-session", userId: "owner" },
				user: {
					createdAt: "2026-01-01",
					email: "owner@example.test",
					emailVerified: true,
					id: "owner",
					name: "Owner",
					updatedAt: "2026-01-01",
				},
			};
		else if (path === "/bank-sync") data = { connections: [], country: "BR", providers: [] };
		else if (path === "/country-preferences") data = { preferredCountry: "BR" };
		else if (path === "/currency-preferences") data = { preferredCurrency: "BRL" };
		else if (path === "/yield-calendar") data = { countries: [], coverage: [] };
		else if (path === "/loans") data = loans;
		return route.fulfill({ body: JSON.stringify(data), contentType: "application/json", status: 200 });
	});
	const shot = async (name: string) => {
		if (SHOTS)
			await page.screenshot({ fullPage: true, path: `${SHOTS}/${name}-${info.project.name}.png` });
	};

	await page.goto(`${baseURL}/loans`, { waitUntil: "commit" });
	await expect(page.getByText("Banco ativo")).toBeVisible();
	const summary = page.locator("dl").first();
	await expect(summary).toContainText("Restante");
	await expect(summary).toContainText("R$ 1.000,00");
	await expect(summary).toContainText("Para quitar");
	await expect(summary).toContainText("R$ 750,00");
	await expect(summary).toContainText("Parcelas por mês");
	await expect(summary).toContainText("R$ 100,00");
	await expect(summary).toContainText("Meses restantes");
	await expect(summary.getByText("10", { exact: true })).toBeVisible();
	await expect(page.getByText("Filtros")).toHaveCount(0);
	await expect(page.getByText("2 empréstimos", { exact: true })).toBeVisible();
	await expect(page.getByText(/Banco quitado/)).toHaveCount(0);
	await shot("collapsed");

	await page.getByRole("button", { name: "Expandir empréstimos quitados" }).click();
	await expect(page.getByText(/Banco quitado/)).toHaveText(["Banco quitado A", "Banco quitado B"]);
	await expect(page.getByText("Total pago")).toHaveCount(2);
	await expect(page.getByText("Banco ativo")).toBeVisible();
	expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
	await page.waitForTimeout(400);
	await shot("expanded");
	await page.getByRole("button", { name: "Minimizar empréstimos quitados" }).click();
	await expect(page.getByText(/Banco quitado/)).toHaveCount(0);

	loans = loans.slice(1);
	await page.reload({ waitUntil: "commit" });
	await expect(page.getByText("Nenhum empréstimo ativo.")).toBeVisible();
	await shot("only-settled");
	expect(errors).toEqual([]);
});

test("Large totals never overlap in the loans summary", async ({ page, baseURL }, info) => {
	await page.routeWebSocket("**", socket => socket.close());
	await page.route("**/*", async route => {
		const url = new URL(route.request().url());
		const path = url.pathname.replace(/^\/api(?=\/)/, "").replace(/(?<=.)\/$/, "");
		if (url.origin === baseURL) return route.continue();
		if (
			!["127.0.0.1", "localhost"].includes(url.hostname) &&
			!["fetch", "xhr"].includes(route.request().resourceType())
		)
			return route.abort();
		let data: unknown = [];
		if (path.includes("/auth/get-session"))
			data = {
				session: { expiresAt: "2099-01-01T00:00:00Z", id: "test-session", userId: "owner" },
				user: {
					createdAt: "2026-01-01",
					email: "owner@example.test",
					emailVerified: true,
					id: "owner",
					name: "Owner",
					updatedAt: "2026-01-01",
				},
			};
		else if (path === "/bank-sync") data = { connections: [], country: "BR", providers: [] };
		else if (path === "/country-preferences") data = { preferredCountry: "BR" };
		else if (path === "/currency-preferences") data = { preferredCurrency: "BRL" };
		else if (path === "/yield-calendar") data = { countries: [], coverage: [] };
		else if (path === "/loans")
			data = [
				{
					...loan("large", "Banco", 0),
					installmentAmount: 14725.29,
					remainingInstallments: 746,
					remainingPrincipal: 2205132.76,
					remainingTotal: 3311303.84,
					totalInstallments: 746,
				},
			];
		return route.fulfill({ body: JSON.stringify(data), contentType: "application/json", status: 200 });
	});
	await page.goto(`${baseURL}/loans`, { waitUntil: "commit" });
	const summary = page.locator("dl").first();
	await expect(summary).toContainText("R$ 3.311.303,84");
	await expect(summary).toContainText("R$ 14.725,29");
	await page.evaluate(() => document.fonts.ready);
	const widths = info.project.name === "mobile" ? [360, 412] : [640, 768, 1025, 1280, 1690];
	for (const width of widths) {
		await page.setViewportSize({ height: 900, width });
		const problems = await summary.evaluate(list => {
			const bounds = list.getBoundingClientRect();
			// The rendered text, since an overflowing amount is wider than its own box.
			const boxes = [...list.children].map(stat => {
				const range = document.createRange();
				range.selectNodeContents(stat);
				const rects = [...range.getClientRects()];
				return {
					bottom: Math.max(...rects.map(rect => rect.bottom)),
					left: Math.min(...rects.map(rect => rect.left)),
					right: Math.max(...rects.map(rect => rect.right)),
					text: stat.textContent,
					top: Math.min(...rects.map(rect => rect.top)),
				};
			});
			return boxes.flatMap((box, index) => [
				...(box.right > bounds.right + 1 ? [`${box.text} leaves the card`] : []),
				...boxes
					.slice(index + 1)
					.filter(
						other =>
							box.left < other.right &&
							other.left < box.right &&
							box.top < other.bottom &&
							other.top < box.bottom,
					)
					.map(other => `${box.text} overlaps ${other.text}`),
			]);
		});
		expect(problems, `at ${width}px`).toEqual([]);
		if (SHOTS) await page.screenshot({ path: `${SHOTS}/large-totals-${width}.png` });
	}
});

test("A payoff far below the debt needs confirmation and keeps what was contracted", async ({
	page,
	baseURL,
}, info) => {
	let book = createLoanContract("wrong", "bank", {
		amortization: "PRICE",
		charges: [],
		currency: "BRL",
		discount: "PRESENT_VALUE",
		firstDueDate: "2099-02-10",
		graceInterest: "PAY",
		graceMonths: 0,
		lateFinePercent: 0,
		lateMonthlyPercent: 0,
		principalAmount: 600,
		rate: { fixedPeriod: "MONTHLY", fixedRate: 0 },
		startDate: "2026-01-10",
		totalInstallments: 18,
	});
	const accepted: unknown[] = [];
	const updates: Record<string, unknown>[] = [];
	await page.routeWebSocket("**", socket => socket.close());
	await page.route("**/*", async route => {
		const request = route.request();
		const url = new URL(request.url());
		const path = url.pathname.replace(/^\/api(?=\/)/, "").replace(/(?<=.)\/$/, "");
		if (url.origin === baseURL) return route.continue();
		if (
			!["127.0.0.1", "localhost"].includes(url.hostname) &&
			!["fetch", "xhr"].includes(request.resourceType())
		)
			return route.abort();
		let data: unknown = [];
		if (path.includes("/auth/get-session"))
			data = {
				session: { expiresAt: "2099-01-01T00:00:00Z", id: "test-session", userId: "owner" },
				user: {
					createdAt: "2026-01-01",
					email: "owner@example.test",
					emailVerified: true,
					id: "owner",
					name: "Owner",
					updatedAt: "2026-01-01",
				},
			};
		else if (path === "/bank-sync") data = { connections: [], country: "BR", providers: [] };
		else if (path === "/country-preferences") data = { preferredCountry: "BR" };
		else if (path === "/yield-calendar") data = { countries: [], coverage: [] };
		else if (path === "/financial-institutions")
			data = [{ countryCodes: ["BR"], currency: "BRL", id: "bank", name: "Banco", status: "APPROVED" }];
		else if (path === "/loans")
			data = [
				{
					...loan("wrong", "Banco", 0),
					...loanContractSummary(book),
					contractBook: book,
					institutionId: "bank",
					principalAmount: 600,
				},
			];
		else if (path === "/loans/wrong/contract") {
			if (request.method() === "PATCH") updates.push(request.postDataJSON());
			data = book;
		} else if (path === "/loans/wrong/simulate")
			data = simulateLoanOperation(book, request.postDataJSON());
		else if (path === "/loans/wrong/execute") {
			const { booking, simulation } = request.postDataJSON();
			accepted.push(booking.acceptShortfall);
			book = applyLoanSimulation(book, simulation, {
				accountAmount: null,
				accountCurrency: null,
				accountId: null,
				id: booking.id,
			});
			data = book;
		}
		return route.fulfill({ body: JSON.stringify(data), contentType: "application/json", status: 200 });
	});
	const shot = async (name: string) => {
		if (!SHOTS) return;
		await page.waitForTimeout(500);
		await page.screenshot({ path: `${SHOTS}/${name}-${info.project.name}.png` });
	};

	await page.goto(`${baseURL}/loans`, { waitUntil: "commit" });
	await page.getByRole("button", { name: "Ver parcelas e pagamentos" }).click();
	await expect(page.getByText(/600,00 \| PRICE \| 18 parcelas/)).toBeVisible();
	await page.getByText("Regras do contrato").click();
	await expect(page.getByText("PRICE - prestação fixa")).toBeVisible();
	await page.getByText("Regras do contrato").click();
	await page.getByRole("button", { name: "Ações da tela" }).last().click();
	await page.getByText("Antecipar ou pagar", { exact: true }).last().click();
	await page.getByRole("button", { name: "Todas (18)" }).click();
	await page.getByLabel("Valor real").fill("135,17");
	await page.getByRole("button", { name: "Registrar antecipação" }).click();
	await expect(page.getByText("Confira o valor real")).toBeVisible();
	expect(accepted).toEqual([]);
	await expect(page.getByText("Confira o valor real")).toBeInViewport();
	await shot("shortfall");
	await page.getByRole("button", { name: "Confirmar desconto" }).click();
	await expect(page.getByText("0 parcelas pendentes")).toBeVisible();
	expect(accepted).toEqual([true]);
	await expect(page.getByText(/600,00 \| PRICE \| 18 parcelas/)).toBeVisible();
	await page.getByText("Histórico de pagamentos").click();
	await expect(page.getByText(/Desconto de .*464,83/)).toBeVisible();
	await expect(page.getByText("Parcelas 1 a 18")).toBeVisible();
	await shot("settled-contract");

	await page.getByRole("button", { name: "Editar contrato" }).click();
	await expect(page.getByText(/600,00 em 18 parcelas/)).toBeVisible();
	await page.getByText(/600,00 em 18 parcelas/).scrollIntoViewIfNeeded();
	await shot("settled-editor");
	await page.getByLabel("Descrição").fill("Reforma");
	await page.getByRole("button", { exact: true, name: "Salvar" }).click();
	await expect.poll(() => updates.length).toBe(1);
	expect(updates[0]).toMatchObject({ description: "Reforma" });
	expect(updates[0]).not.toHaveProperty("terms");
	await expect(page.getByRole("dialog")).toHaveCount(1);
	await page.getByRole("button", { name: /^(Fechar|Close)$/ }).click();
	await expect(page.getByRole("dialog")).toHaveCount(0);
	await page.getByRole("button", { name: "Expandir empréstimos quitados" }).click();
	await expect(page.getByText("Valor contratado")).toBeVisible();
	await shot("settled-card");
});

/** Opens the contract editor of one loan; `saved` overrides the listed loan and `data` answers other paths. */
async function openContractEditor(
	page: Page,
	baseURL: string | undefined,
	{
		data: extra = {},
		saved = {},
	}: { data?: Record<string, unknown>; saved?: Record<string, unknown> } = {},
) {
	const signed = createLoanContract("sync-loan", "bank", {
		amortization: "PRICE",
		charges: [],
		currency: "BRL",
		discount: "PRESENT_VALUE",
		firstDueDate: "2026-02-10",
		graceInterest: "PAY",
		graceMonths: 0,
		lateFinePercent: 0,
		lateMonthlyPercent: 0,
		principalAmount: 1000,
		rate: { fixedPeriod: "MONTHLY", fixedRate: 1 },
		startDate: "2026-01-10",
		totalInstallments: 12,
	});
	const [first] = outstandingLoanSchedule(signed);
	const book = recordLoanPayment(signed, {
		accountAmount: null,
		accountCurrency: null,
		accountId: null,
		amount: first!.principal + first!.interest,
		date: "2026-02-10",
		expectedRevision: signed.revision,
		id: "first-payment",
	});
	const openPrincipal = outstandingLoanSchedule(book).reduce((sum, row) => sum + row.principal, 0);
	const bankLoan = {
		candidateLoanIds: [],
		connectionId: null,
		contractNumber: "1",
		currency: "BRL",
		id: "sync-loan-source",
		installmentAmount: 89,
		institutionId: "bank",
		kind: "LOAN",
		loanId: "sync-loan",
		name: "Banco",
		outstandingBalance: 1000,
		paidInstallments: 1,
		payments: [],
		payroll: false,
		ported: false,
		principal: 1000,
		reason: null,
		remainingInstallments: 11,
		settledOn: null,
		startDate: "2026-01-10",
		state: "LINKED",
		successor: null,
		totalInstallments: 12,
	};
	const updates: Record<string, unknown>[] = [];
	await page.routeWebSocket("**", socket => socket.close());
	await page.route("**/*", async route => {
		const request = route.request();
		const url = new URL(request.url());
		const path = url.pathname.replace(/^\/api(?=\/)/, "").replace(/(?<=.)\/$/, "");
		if (url.origin === baseURL) return route.continue();
		if (
			!["127.0.0.1", "localhost"].includes(url.hostname) &&
			!["fetch", "xhr"].includes(request.resourceType())
		)
			return route.abort();
		let data: unknown = [];
		if (path.includes("/auth/get-session"))
			data = {
				session: { expiresAt: "2099-01-01T00:00:00Z", id: "test-session", userId: "owner" },
				user: {
					createdAt: "2026-01-01",
					email: "owner@example.test",
					emailVerified: true,
					id: "owner",
					name: "Owner",
					updatedAt: "2026-01-01",
				},
			};
		else if (path === "/bank-sync") data = { connections: [], country: "BR", providers: [] };
		else if (path === "/bank-sync/loans") data = [bankLoan];
		else if (path === "/country-preferences") data = { preferredCountry: "BR" };
		else if (path === "/yield-calendar") data = { countries: [], coverage: [] };
		else if (path === "/financial-institutions")
			data = [{ countryCodes: ["BR"], currency: "BRL", id: "bank", name: "Banco", status: "APPROVED" }];
		else if (path === "/loans")
			data = [
				{
					...loan("sync-loan", "Banco", 0),
					...loanContractSummary(book),
					contractBook: book,
					institutionId: "bank",
					principalAmount: 1000,
					...saved,
				},
			];
		else if (path in extra) data = extra[path];
		else if (path === "/loans/sync-loan/contract") {
			if (request.method() === "PATCH") updates.push(request.postDataJSON());
			data = book;
		}
		return route.fulfill({ body: JSON.stringify(data), contentType: "application/json", status: 200 });
	});
	await page.goto(`${baseURL}/loans?loan=sync-loan`, { waitUntil: "commit" });
	const contract = page.getByRole("dialog", { name: "Contrato do empréstimo" });
	await contract.getByRole("button", { name: "Ações da tela" }).click();
	await page.getByText("Editar contrato", { exact: true }).last().click();
	return { dialog: page.getByRole("dialog", { name: "Editar contrato" }), openPrincipal, updates };
}

test("A bank-synced loan shows its conditions with only the bank-confirmed fields locked", async ({
	page,
	baseURL,
}) => {
	const { dialog, openPrincipal, updates } = await openContractEditor(page, baseURL);
	const principal = dialog.locator("#loan-principal");
	await expect(principal).toBeDisabled();
	await expect(principal).toHaveValue(/1\.000,00/);
	await expect(dialog.locator("#loan-installments")).toBeDisabled();
	// The original contract, not what is left of it after the payment.
	await expect(dialog.locator("#loan-installments")).toHaveValue("12");
	await expect(dialog.locator('input[name="contract-start"]')).toHaveValue("2026-01-10");
	await expect(dialog.locator('input[name="contract-first-due"]')).toHaveValue("2026-02-10");
	await dialog.locator("#loan-fixed-rate").scrollIntoViewIfNeeded();
	if (SHOTS) await page.screenshot({ path: `${SHOTS}/synced-editor-${test.info().project.name}.png` });
	await expect(dialog.locator("#contract-start")).toBeDisabled();
	await expect(dialog.locator("#contract-first-due")).toBeDisabled();
	await expect(dialog.locator("#loan-fixed-rate")).toBeDisabled();
	await expect(dialog.getByRole("combobox", { name: "Amortização" })).toBeDisabled();
	await expect(dialog.getByRole("combobox", { name: "Indicador financeiro" })).toBeDisabled();
	await expect(dialog.getByRole("combobox", { name: "Contagem dos juros" })).toBeEnabled();
	await dialog.getByText("Seguros, tarifas e impostos").click();
	await dialog.getByRole("button", { name: "Adicionar encargo" }).click();
	await dialog.locator("#charge-name-0").fill("IOF");
	await dialog.locator("#charge-amount-0").fill("100,00");
	// Financed charges subtract from the locked principal, keeping the bank's total.
	await expect(principal).toHaveValue(/900,00/);
	await expect(principal).toBeDisabled();
	await dialog.getByRole("checkbox", { name: "Vencimento em fim de semana vai para a segunda" }).check();
	await dialog.getByRole("button", { exact: true, name: "Salvar" }).click();
	await expect.poll(() => updates.length).toBe(1);
	expect(updates[0]).toMatchObject({
		terms: {
			charges: [{ amount: 100, financed: true, name: "IOF" }],
			firstDueDate: "2026-03-10",
			principalAmount: Number((openPrincipal - 100).toFixed(2)),
			totalInstallments: 11,
			workingDueDate: true,
		},
	});
});

test("A loan is paid by payroll deduction or from an account, never both", async ({ page, baseURL }) => {
	const { dialog, updates } = await openContractEditor(page, baseURL, {
		data: {
			"/financial-accounts": [
				{
					assets: [{ assetCode: "BRL", balance: 0, isPrimary: true }],
					currency: "BRL",
					id: "checking",
					institutionId: "bank",
					name: "Corrente",
					type: "CHECKING",
					userId: "owner",
				},
			],
			"/recurring": [
				{
					amount: 5000,
					currency: "BRL",
					destinationFinancialAccountId: "checking",
					id: "salary",
					isActive: true,
					movement: "INCOME",
					name: "Salário",
					startDate: "2026-01-01",
					unit: "MONTH",
					userId: "owner",
				},
			],
		},
		// Saved before the two became exclusive.
		saved: { paymentAccountId: "checking", recurrenceId: "salary" },
	});
	const payroll = dialog.getByRole("combobox", { name: /Desconto em folha/ });
	const account = dialog.getByRole("combobox", { name: "Conta de pagamento" });
	await expect(payroll).toContainText("Salário");
	await expect(account).toHaveCount(0);
	const mobile = page.viewportSize()!.width < 600;
	if (SHOTS) await page.screenshot({ path: `${SHOTS}/payroll-${mobile ? "mobile" : "desktop"}.png` });
	await payroll.click();
	await page.getByRole("option", { name: "Sem desconto automático" }).click();
	await expect(account).toContainText("Corrente");
	await expect(payroll).toHaveCount(0);
	if (SHOTS) {
		const mobile = page.viewportSize()!.width < 600;
		await page.screenshot({ path: `${SHOTS}/account-${mobile ? "mobile" : "desktop"}.png` });
	}
	await account.click();
	await page.getByRole("option", { name: "Sem conta específica" }).click();
	await expect(account).toBeVisible();
	await payroll.click();
	await page.getByRole("option", { name: /Salário/ }).click();
	await expect(account).toHaveCount(0);
	await dialog.getByRole("button", { exact: true, name: "Salvar" }).click();
	await expect.poll(() => updates.length).toBe(1);
	expect(updates[0]).toMatchObject({ paymentAccountId: null });
});
