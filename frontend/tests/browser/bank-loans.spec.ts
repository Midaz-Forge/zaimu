import { expect, test } from "@playwright/test";
import type { BankLoan } from "../../src/lib/api";

const TARGET_URL = process.env.BANK_SYNC_BROWSER_URL ?? "http://127.0.0.1:55441";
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

test("Pending bank contracts are imported, ported and paid from the bank sync screen", async ({ page }) => {
	await page.routeWebSocket("**", socket => socket.close());
	const errors: string[] = [];
	page.on("pageerror", error => errors.push(error.message));
	const requests: { path: string; body: unknown }[] = [];
	let loans: BankLoan[] = [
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
		if (url.origin === TARGET_URL) return route.continue();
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
				lastQueriedAt: null,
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
		else if (path === "/bank-sync/countries") data = { countries: ["BR"] };
		else if (path === "/country-preferences") data = { preferredCountry: "BR" };
		else if (path === "/loans")
			data = [local("loan-new", "Contrato novo"), local("loan-own", "Cadastrado à mão")];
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
		page.getByRole("article").filter({ has: page.getByText(name, { exact: true }) });
	const open = async () => {
		await page.goto(`${TARGET_URL}/settings/bank-sync`, { waitUntil: "commit" });
		await expect(page.getByRole("heading", { name: "Empréstimos e financiamentos" })).toBeVisible();
	};
	await open();
	await page.locator("article").first().scrollIntoViewIfNeeded();
	await page.screenshot({ fullPage: true, path: `${SHOTS}-desktop.png` });

	const payroll = row("Crédito Pessoal Consignado");
	await payroll.getByRole("button", { name: "Importar" }).click();
	// The only salary recurrence comes selected.
	await expect(payroll.getByRole("combobox", { name: "Recorrência do salário" })).toContainText("Salário");
	await payroll.scrollIntoViewIfNeeded();
	await page.screenshot({ path: `${SHOTS}-import.png` });
	await payroll.getByRole("button", { name: "Importar" }).click();
	await expect(page.getByText("Contrato importado")).toBeVisible();

	const old = row("Contrato antigo");
	await expect(old.getByText("Provável portabilidade para Contrato novo", { exact: false })).toBeVisible();
	await old.getByRole("button", { name: "Vincular portabilidade" }).click();
	await expect(old.getByRole("combobox", { name: "Contrato que substituiu este" })).toContainText(
		"Contrato novo",
	);
	await old.scrollIntoViewIfNeeded();
	await page.screenshot({ path: `${SHOTS}-portability.png` });
	// Crossing the mobile breakpoint swaps the shell and remounts the screen, so the form is opened in each width.
	await page.setViewportSize({ height: 844, width: 390 });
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
	await expect(page.getByText("contratos sem pendências")).toBeVisible();

	loans = [{ ...base, id: "payroll", payroll: true, reason: "RECURRENCE" }];
	await page.goto(`${TARGET_URL}/loans`, { waitUntil: "commit" });
	await expect(page.getByText("1 contrato do seu banco precisa de você.")).toBeVisible();
	await page.screenshot({ path: `${SHOTS}-notice.png` });
	await page.setViewportSize({ height: 844, width: 390 });
	await page.screenshot({ path: `${SHOTS}-notice-mobile.png` });
	await page.getByRole("link", { name: "Resolver" }).click();
	await expect(page).toHaveURL(`${TARGET_URL}/settings/bank-sync`);
	expect(errors).toEqual([]);
});
