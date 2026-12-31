import { expect, test } from "@playwright/test";
import { createLoanContract, simulateLoanOperation } from "@zaimu/finance/loan-contract";
import type { BankLoan } from "../../src/lib/api";

const SHOTS = process.env.BANK_LOANS_SCREENSHOTS ?? "/tmp/zaimu-bank-loans";
const base: BankLoan = {
	candidateLoanIds: [],
	connectionId: "connection",
	contractNumber: "000123",
	currency: "BRL",
	id: "bank",
	installmentAmount: 219.4,
	institutionId: "bank",
	kind: "LOAN",
	loanId: null,
	name: "Empréstimo pessoal",
	outstandingBalance: 9500,
	paidInstallments: 10,
	payments: [],
	payroll: false,
	ported: false,
	principal: 10_000,
	reason: null,
	remainingInstallments: 86,
	settledOn: null,
	startDate: "2026-02-10",
	state: "PENDING",
	successor: null,
	totalInstallments: 96,
};
const local = (id: string, description: string) => ({
	amortization: "PRICE",
	currency: "BRL",
	description,
	dueDay: 10,
	firstDueDate: "2026-03-10",
	id,
	installmentAmount: 219.4,
	institutionId: "bank",
	interestRate: 0.018,
	lender: "Banco simulado",
	principalAmount: 10_000,
	remainingInstallments: 86,
	remainingTotal: 18_000,
	startDate: "2026-02-10",
	totalInstallments: 96,
	userId: "owner",
});

test("Pending bank contracts are imported, ported and paid from the bank sync screen", async ({
	page,
	baseURL,
}) => {
	await page.routeWebSocket("**", socket => socket.close());
	const errors: string[] = [];
	page.on("pageerror", error => errors.push(error.message));
	const requests: { path: string; body: unknown }[] = [];
	let loans: BankLoan[] = [
		{
			...base,
			candidateLoanIds: ["loan-own"],
			id: "ambiguous",
			name: "Contrato parecido",
			reason: "AMBIGUOUS",
			startDate: "2026-05-01",
		},
		{
			...base,
			id: "payroll",
			name: "Crédito Pessoal Consignado",
			payroll: true,
			reason: "RECURRENCE",
			startDate: "2026-06-01",
		},
		{
			...base,
			id: "old",
			installmentAmount: null,
			name: "Contrato antigo",
			outstandingBalance: 0,
			reason: "ABANDONED",
			startDate: "2025-04-01",
			successor: { id: "current", loanId: "loan-new", name: "Contrato novo", startDate: "2026-02-10" },
		},
		{
			...base,
			id: "replaced",
			name: "Contrato trocado",
			outstandingBalance: 0,
			reason: "ABANDONED",
			startDate: "2025-03-01",
			successor: {
				id: "ambiguous",
				loanId: null,
				name: "Contrato parecido",
				startDate: "2026-05-01",
			},
		},
		{
			...base,
			id: "current",
			loanId: "loan-new",
			name: "Contrato novo",
			payments: [
				{
					amount: 219.4,
					candidates: [
						{ amount: 219.4, date: "2026-03-11", description: "Débito parcela", id: "debit" },
					],
					date: "2026-03-10",
					id: "p1",
				},
			],
			state: "LINKED",
		},
		{
			...base,
			id: "done",
			loanId: "loan-done",
			name: "Contrato quitado",
			settledOn: "2025-01-10",
			state: "LINKED",
		},
	];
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
		else if (path === "/bank-sync")
			data = {
				connections: [
					{
						bankName: "Banco simulado",
						bankUpdatedAt: null,
						bindings: [],
						externalId: "consent",
						holder: null,
						id: "connection",
						institutionId: "inst",
						logoUrl: null,
						provider: "POLP",
						remoteAccounts: [
							{ currencyCode: "BRL", id: "remote", kind: "BANK", name: "Conta bancária" },
						],
						status: "AUTHORISED",
					},
				],
				country: "BR",
				providers: [
					{
						available: true,
						countries: ["BR"],
						credentials: {
							business: null,
							personal: { digits: 11, label: "CPF", mask: "000.000.000-00" },
						},
						id: "POLP",
						name: "Polp",
						webhooks: true,
					},
				],
			};
		else if (path === "/yield-calendar")
			data = {
				countries: [{ code: "BR", currencies: ["BRL"], holidays: [], name: "Brasil" }],
				coverage: [],
			};
		else if (path === "/bank-sync/loans") data = loans;
		else if (path.startsWith("/bank-sync/loans/")) {
			requests.push({ body: request.postDataJSON(), path });
			const id = path.split("/")[3];
			loans = loans.map(loan =>
				loan.id === id
					? { ...loan, loanId: loan.loanId ?? id!, payments: [], reason: null, state: "LINKED" }
					: loan,
			);
			data = { success: true };
		} else if (path === "/bank-sync/sync") data = { reviews: [], run: null };
		else if (path === "/bank-sync/stores") data = { groups: [], rules: [] };
		else if (path === "/bank-sync/countries") data = { countries: ["BR"] };
		else if (path === "/country-preferences") data = { preferredCountry: "BR" };
		else if (path === "/loans")
			data = [
				local("loan-new", "Contrato novo"),
				local("loan-own", "Cadastrado à mão"),
				{ ...local("mercado-pago", "Mercado Pago"), lender: "Mercado Pago", principalAmount: 600 },
			];
		else if (path === "/recurring" || path === "/recurrences")
			data = [
				{
					amount: 5000,
					currency: "BRL",
					destinationFinancialAccountId: "local",
					id: "salary",
					interval: 1,
					isActive: true,
					movement: "INCOME",
					name: "Salário",
					startDate: "2024-01-05",
					unit: "MONTH",
					userId: "owner",
				},
			];
		return route.fulfill({ body: JSON.stringify(data), contentType: "application/json", status: 200 });
	});
	const row = (name: string) =>
		page
			.getByRole("article")
			.filter({ has: page.locator("p").and(page.getByText(name, { exact: true })) });
	// Pending contracts live in the sync pendencies dialog, opened from the summary card.
	const pendenciesDialog = () =>
		page.getByRole("dialog").filter({ hasText: "Pendências da sincronização" });
	const openPendencies = async () => {
		const dialog = pendenciesDialog();
		if (!(await dialog.isVisible())) {
			await page.getByRole("button", { name: "Ver pendências da sincronização" }).click();
			await expect(dialog).toBeVisible();
		}
		// Each bank's pending contracts live in their own collapsible section.
		const bank = dialog
			.locator("section")
			.filter({ has: page.getByRole("heading", { exact: true, name: "Banco simulado" }) });
		const expand = bank.getByRole("button", { exact: true, name: "Expandir" });
		if (await expand.isVisible()) await expand.click();
		return dialog;
	};
	const open = async () => {
		await page.goto(`${baseURL}/bank-sync`, { waitUntil: "commit" });
		await expect(page.getByText("5 contratos de empréstimo (1 pagamento sem saída)")).toBeVisible();
		await openPendencies();
		await expect(page.getByRole("heading", { name: "Empréstimos e financiamentos" })).toBeVisible();
	};
	await open();
	await page.locator("article").first().scrollIntoViewIfNeeded();
	await page.screenshot({ fullPage: true, path: `${SHOTS}-desktop.png` });

	const similar = row("Contrato parecido");
	// A successor that was not imported yet is reached in the same list.
	const replaced = row("Contrato trocado");
	await replaced.getByRole("link", { name: "Contrato parecido" }).click();
	await expect(similar).toBeFocused();
	await expect(similar).toBeInViewport();
	await page.screenshot({ path: `${SHOTS}-successor-card.png` });
	await similar.getByRole("button", { name: "Importar" }).click();
	// Only the compatible local loans are offered; an unrelated Mercado Pago loan never appears.
	const similarSelect = similar.getByRole("combobox", { name: "Empréstimo no Zaimu" });
	await expect(similarSelect).toContainText("Cadastrado à mão");
	await similarSelect.click();
	await expect(page.getByRole("option")).toHaveCount(2);
	await expect(page.getByRole("option", { name: /Mercado Pago/ })).toHaveCount(0);
	await page.keyboard.press("Escape");
	await similar.getByRole("button", { name: "Descartar" }).click();

	const payroll = row("Crédito Pessoal Consignado");
	await payroll.getByRole("button", { name: "Importar" }).click();
	// With no compatible local loan there is nothing to reconcile against.
	await expect(payroll.getByRole("combobox", { name: "Empréstimo no Zaimu" })).toHaveCount(0);
	// The only salary recurrence comes selected.
	await expect(payroll.getByRole("combobox", { name: "Recorrência do salário" })).toContainText("Salário");
	await payroll.scrollIntoViewIfNeeded();
	await page.screenshot({ path: `${SHOTS}-import.png` });
	await payroll.getByRole("button", { name: "Importar" }).click();
	await expect(page.getByText("Contrato importado")).toBeVisible();

	const old = row("Contrato antigo");
	await expect(old.getByText("Provável portabilidade para Contrato novo", { exact: false })).toBeVisible();
	await old.scrollIntoViewIfNeeded();
	await expect(old.getByRole("link", { name: "Contrato novo" })).toHaveAttribute(
		"href",
		/\/loans\?loan=loan-new$/,
	);
	await old.screenshot({ path: `${SHOTS}-portability-notice.png` });
	await old.getByRole("button", { name: "Vincular portabilidade" }).click();
	await expect(old.getByRole("combobox", { name: "Contrato que substituiu este" })).toContainText(
		"Contrato novo",
	);
	await old.scrollIntoViewIfNeeded();
	await page.screenshot({ path: `${SHOTS}-portability.png` });
	// Crossing the mobile breakpoint swaps the shell and remounts the screen, so the form is opened in each width.
	await page.setViewportSize({ height: 844, width: 390 });
	await expect(page.getByRole("navigation", { name: "Navegação móvel" })).toBeVisible();
	await openPendencies();
	await old
		.getByText("Provável portabilidade para Contrato novo", { exact: false })
		.scrollIntoViewIfNeeded();
	await old.screenshot({ path: `${SHOTS}-portability-notice-mobile.png` });
	await old.getByRole("button", { name: "Vincular portabilidade" }).click();
	await old.getByRole("button", { exact: true, name: "Vincular" }).scrollIntoViewIfNeeded();
	await page.screenshot({ path: `${SHOTS}-portability-mobile.png` });
	expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
	await old.getByRole("button", { exact: true, name: "Vincular" }).click();
	await expect(page.getByText("Portabilidade vinculada")).toBeVisible();

	const current = row("Contrato novo");
	await current.getByRole("combobox", { name: "Como foi pago" }).click();
	await page.getByRole("option", { name: "Débito parcela" }).click();
	await current.getByRole("button", { name: "Registrar pagamento" }).click();
	await expect(page.getByText("Pagamento registrado")).toBeVisible();

	expect(requests).toEqual([
		{
			body: {
				action: "IMPORT",
				institutionId: null,
				loanId: null,
				recurrenceId: "salary",
				successorLoanId: null,
			},
			path: "/bank-sync/loans/payroll/resolve",
		},
		{
			body: {
				action: "PORTABILITY",
				institutionId: null,
				loanId: null,
				recurrenceId: null,
				successorLoanId: "loan-new",
			},
			path: "/bank-sync/loans/old/resolve",
		},
		{ body: { transactionId: "debit" }, path: "/bank-sync/loans/current/payments/p1" },
	]);
	const pendencies = pendenciesDialog();
	await expect(
		pendencies.getByRole("article").filter({ hasText: "Crédito Pessoal Consignado" }),
	).toHaveCount(0);
	await expect(row("Contrato parecido")).toBeVisible();
	while (await page.getByRole("dialog").count()) await page.keyboard.press("Escape");
	await page.getByRole("heading", { exact: true, name: "Banco simulado" }).click();
	await expect(page.getByRole("dialog").getByText("contratos sem pendências")).toBeVisible();

	loans = [{ ...base, id: "payroll", payroll: true, reason: "RECURRENCE" }];
	await page.goto(`${baseURL}/loans`, { waitUntil: "commit" });
	await expect(page.getByText("1 contrato do seu banco precisa de você.")).toBeVisible();
	await page.screenshot({ path: `${SHOTS}-notice.png` });
	await page.setViewportSize({ height: 844, width: 390 });
	await page.screenshot({ path: `${SHOTS}-notice-mobile.png` });
	await page.getByRole("link", { name: "Resolver" }).click();
	await expect(page).toHaveURL(`${baseURL}/bank-sync`);
	expect(errors).toEqual([]);
});

test("An advance is registered without simulating or informing the creditor's value", async ({
	context,
	baseURL,
}) => {
	await context.routeWebSocket("**", socket => socket.close());
	const book = createLoanContract("loan-new", "bank", {
		amortization: "PRICE",
		charges: [],
		currency: "BRL",
		discount: "PRESENT_VALUE",
		firstDueDate: "2027-01-10",
		graceMonths: 0,
		lateFinePercent: 0,
		lateMonthlyPercent: 0,
		principalAmount: 1200,
		rate: { monthly: 0.02 },
		startDate: "2026-12-10",
		totalInstallments: 12,
	});
	let executed: { simulation: { amount: number; input: { quotedAmount?: number } } } | undefined;
	await context.route("**/*", async route => {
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
		else if (path === "/yield-calendar")
			data = {
				countries: [{ code: "BR", currencies: ["BRL"], holidays: [], name: "Brasil" }],
				coverage: [],
			};
		else if (path === "/loans") data = [local("loan-new", "Contrato novo")];
		else if (path === "/loans/loan-new/contract") data = book;
		else if (path === "/loans/loan-new/simulate")
			data = simulateLoanOperation(book, request.postDataJSON());
		else if (path === "/loans/loan-new/execute") {
			executed = request.postDataJSON();
			data = book;
		}
		return route.fulfill({ body: JSON.stringify(data), contentType: "application/json", status: 200 });
	});
	// Resizing across the mobile breakpoint remounts the screen, so each width gets its own page.
	const open = async (width: number, height: number, suffix: string) => {
		const page = await context.newPage();
		await page.setViewportSize({ height, width });
		await page.goto(`${baseURL}/loans?loan=loan-new`, { waitUntil: "commit" });
		// The list behind has its own action button, rendered before the contract dialog opens.
		const contract = page.getByRole("dialog", { name: "Contrato do empréstimo" });
		await contract.getByRole("button", { name: "Ações da tela" }).click();
		await page.getByText("Antecipar ou pagar", { exact: true }).last().click();
		const register = page.getByRole("button", { name: "Registrar antecipação" });
		await expect(register).toBeEnabled();
		await register.scrollIntoViewIfNeeded();
		await page.screenshot({ path: `${SHOTS}-advance${suffix}.png` });
		return { page, register };
	};
	await (await open(390, 844, "-mobile")).page.close();
	const { page, register } = await open(1280, 900, "");
	await register.click();
	await expect(page.getByText("Antecipação registrada")).toBeVisible();
	expect(executed?.simulation.input.mode).toBe("BACK");
	expect(executed?.simulation.input.quotedAmount).toBeUndefined();
	expect(executed?.simulation.amount).toBeGreaterThan(0);
});
