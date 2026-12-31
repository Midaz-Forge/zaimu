import { expect, test } from "@playwright/test";
import {
	applyLoanSimulation,
	createLoanContract,
	loanContractSummary,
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
