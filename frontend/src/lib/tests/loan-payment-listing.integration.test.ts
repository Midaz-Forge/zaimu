import { expect, test } from "bun:test";
import { IDBFactory } from "fake-indexeddb";

test("a guest loan payment is listed in the transactions of the paying account", async () => {
	const values = new Map<string, string>();
	Object.defineProperty(globalThis, "indexedDB", { configurable: true, value: new IDBFactory() });
	Object.defineProperty(globalThis, "localStorage", {
		configurable: true,
		value: {
			getItem: (key: string) => values.get(key) ?? null,
			removeItem: (key: string) => values.delete(key),
			setItem: (key: string, value: string) => values.set(key, value),
		},
	});
	Object.defineProperty(globalThis, "window", {
		configurable: true,
		value: { location: { origin: "http://localhost" } },
	});
	const { useAuthStore } = await import("../../stores");
	useAuthStore.setState({ guestId: "guest_loans", isAuthenticated: false, isGuestMode: true, user: null });
	const { dataService } = await import("../dataService");
	const storage = await import("../localStorage");
	const loan = await dataService.loans.create({
		amortization: "PRICE",
		dueDay: 10,
		firstDueDate: "2026-02-10",
		installmentAmount: 0,
		institutionId: "institution",
		interestRate: 0,
		lender: "Banco",
		principalAmount: 100,
		startDate: "2026-01-10",
		totalInstallments: 1,
	});
	const account = await dataService.accounts.create({ name: "Carteira", type: "CASH" } as never);
	await dataService.loans.pay(loan.id, 1, "2026-02-10", account.id);

	const page = await dataService.transactions.getDailyPage({ financialAccountId: account.id });

	expect(page.days.flatMap(day => day.transactions)).toEqual([
		expect.objectContaining({
			amount: 100,
			description: "Pagamento de empréstimo - Banco",
			originFinancialAccountId: account.id,
		}),
	]);
	expect(await storage.localTransactions.getAll()).toHaveLength(0);
});
