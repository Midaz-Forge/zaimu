import { expect, test } from "bun:test";
import { addBookRefund, type CreditBook, newBookPurchase } from "@zaimu/finance/credit-book";
import { guestRewardTransactions } from "./guest-reward-transactions";

const emptyBook = (): CreditBook => ({
	card: {
		dueDay: 28,
		id: "card",
		ignoreStatementsBefore: null,
		institutionId: "bank",
		statementDay: 20,
		userId: "owner",
	},
	charges: [],
	installments: [],
	payments: [],
	purchases: [],
	refunds: [],
	statements: [],
});

test("guest statement lists card cashback credits and refund reversals as read-only entries", () => {
	const book = emptyBook();
	const purchase = newBookPurchase(book, {
		cashbackAccountId: "rewards",
		cashbackAmount: 3,
		description: "Compra",
		installments: 1,
		purchaseDate: "2026-01-01",
		storeName: "Mercado Livre",
		totalAmount: 300,
	});
	const refund = addBookRefund(book, purchase.id, { amount: 100, creditDate: "2026-01-10" });
	const rows = guestRewardTransactions([book], new Set(["rewards"]));
	expect(rows.map(({ createdAt: _createdAt, ...row }) => row)).toEqual([
		{
			amount: 3,
			bookingCurrency: "BRL",
			currency: "BRL",
			date: "2026-01-01",
			description: "Cashback - Mercado Livre",
			destinationFinancialAccountId: "rewards",
			id: `cashback:card:${purchase.id}`,
			isHidden: false,
			rewardKind: "CARD",
			source: "FINANCIAL_ACCOUNT",
			type: "INCOME",
		},
		{
			amount: 1,
			bookingCurrency: "BRL",
			currency: "BRL",
			date: "2026-01-10",
			description: "Estorno de cashback - Mercado Livre",
			id: `cashback:reversal:${refund.id}`,
			isHidden: false,
			originFinancialAccountId: "rewards",
			rewardKind: "REVERSAL",
			source: "FINANCIAL_ACCOUNT",
			type: "EXPENSE",
		},
	]);
});

test("guest rewards of other accounts and zero reversals stay out of the statement", () => {
	const book = emptyBook();
	const purchase = newBookPurchase(book, {
		cashbackAccountId: "rewards",
		cashbackAmount: 0.00001,
		description: "Compra",
		installments: 1,
		purchaseDate: "2026-01-01",
		totalAmount: 1000,
	});
	addBookRefund(book, purchase.id, { amount: 1, creditDate: "2026-01-02" });
	expect(guestRewardTransactions([book], new Set(["other"]))).toEqual([]);
	expect(guestRewardTransactions([book], new Set(["rewards"])).map(row => [row.type, row.amount])).toEqual([
		["INCOME", 0.00001],
	]);
});
