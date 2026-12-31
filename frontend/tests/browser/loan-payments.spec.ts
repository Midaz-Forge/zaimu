import { expect, test } from "@playwright/test";
import {
	createLoanContract,
	outstandingLoanSchedule,
	recordLoanPayment,
	removeLoanReceipt,
	reverseLoanReceipt,
} from "@zaimu/finance/loan-contract";

const SHOTS = process.env.LOAN_PAYMENTS_SCREENSHOTS ?? "/tmp/zaimu-loan-payments";

test("The payment history deletes only payments without a transaction and never lists reversals", async ({
	context,
	baseURL,
}) => {
	await context.routeWebSocket("**", socket => socket.close());
	let book = createLoanContract("loan", "bank", {
		amortization: "PRICE",
		charges: [],
		currency: "BRL",
		discount: "PRESENT_VALUE",
		firstDueDate: "2026-10-10",
		graceInterest: "PAY",
		graceMonths: 0,
		lateFinePercent: 0,
		lateMonthlyPercent: 0,
		principalAmount: 1200,
		rate: { fixedRate: 2 },
		startDate: "2026-09-10",
		totalInstallments: 12,
	});
	const pay = (id: string, date: string, transactionId: string | null) => {
		const row = outstandingLoanSchedule(book)[0]!;
		const amount = row.principal + row.interest + row.charges;
		book = recordLoanPayment(book, {
			accountAmount: transactionId && amount,
			accountCurrency: transactionId && "BRL",
			accountId: transactionId && "account",
			amount,
			date,
			expectedRevision: book.revision,
			id,
		} as Parameters<typeof recordLoanPayment>[1]);
		book.receipts.at(-1)!.transactionId = transactionId;
	};
	pay("undone", "2026-10-09", null);
	book = reverseLoanReceipt(book, "undone", "reversal", "2026-10-09", book.revision);
	pay("listed", "2026-10-10", "expense");
	pay("loose", "2026-11-10", null);
	const complete = book;
	const removed: string[] = [];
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
		else if (path === "/country-preferences") data = { preferredCountry: "BR" };
		else if (path === "/bank-sync") data = { connections: [], country: "BR", providers: [] };
		else if (path === "/yield-calendar")
			data = {
				countries: [{ code: "BR", currencies: ["BRL"], holidays: [], name: "Brasil" }],
				coverage: [],
			};
		else if (path === "/loans")
			data = [
				{
					amortization: "PRICE",
					contractBook: book,
					currency: "BRL",
					description: "Empréstimo pessoal",
					dueDay: 10,
					firstDueDate: "2026-10-10",
					id: "loan",
					installmentAmount: 113.47,
					institutionId: "bank",
					interestRate: 0.02,
					lender: "Banco simulado",
					principalAmount: 1200,
					remainingInstallments: 10,
					remainingTotal: 1140,
					startDate: "2026-09-10",
					totalInstallments: 12,
					userId: "owner",
				},
			];
		else if (path === "/loans/loan/contract") data = book;
		else if (request.method() === "DELETE") {
			removed.push(`${path}${url.search}`);
			book = removeLoanReceipt(book, "loose", "gone", book.revision);
			data = book;
		}
		return route.fulfill({ body: JSON.stringify(data), contentType: "application/json", status: 200 });
	});
	const open = async (width: number, height: number) => {
		const page = await context.newPage();
		await page.setViewportSize({ height, width });
		await page.goto(`${baseURL}/loans?loan=loan`, { waitUntil: "commit" });
		const contract = page.getByRole("dialog", { name: "Contrato do empréstimo" });
		await expect(contract.getByText("Contrato do empréstimo")).toBeVisible();
		const row = contract.getByText("10/11/2026 - Pagamento");
		await expect(contract.getByText("2 registros")).toBeVisible();
		if (!(await row.isVisible())) await contract.getByText("Histórico de pagamentos").click();
		await row.scrollIntoViewIfNeeded();
		await page.waitForTimeout(400);
		return { contract, page };
	};
	const mobile = await open(390, 844);
	await mobile.page.screenshot({ path: `${SHOTS}-mobile.png` });
	await mobile.page.close();
	const { contract, page } = await open(1280, 900);
	await expect(contract.getByText("10/10/2026 - Pagamento")).toBeVisible();
	await expect(contract.getByText("Parcela 2", { exact: true })).toBeVisible();
	await expect(contract.getByText("Parcela 1", { exact: true })).toBeVisible();
	expect((await contract.getByText("10/11/2026 - Pagamento").boundingBox())!.y).toBeLessThan(
		(await contract.getByText("10/10/2026 - Pagamento").boundingBox())!.y,
	);
	await expect(contract.getByText(/estorn/i)).toHaveCount(0);
	await expect(contract.getByText("09/10/2026 - Pagamento")).toHaveCount(0);
	const remove = contract.getByRole("button", { name: "Excluir pagamento" });
	await expect(remove).toHaveCount(1);
	await page.screenshot({ path: `${SHOTS}.png` });
	await remove.click();
	await contract.getByRole("button", { name: "Excluir este pagamento?" }).click();
	await expect(contract.getByText("10/11/2026 - Pagamento")).toHaveCount(0);
	expect(removed).toEqual([`/loans/loan/receipts/loose?expectedRevision=${complete.revision}`]);
	// The payment left has a transaction: it is deleted there.
	await expect(remove).toHaveCount(0);
	await page.screenshot({ path: `${SHOTS}-after.png` });
});
