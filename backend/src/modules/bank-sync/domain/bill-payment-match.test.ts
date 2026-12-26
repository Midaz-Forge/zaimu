import { describe, expect, it } from "bun:test";
import { matchBillPaymentCard } from "./bill-payment-match";

describe("matchBillPaymentCard", () => {
	const cards = [
		{
			bills: [
				{
					dueDate: "2026-12-03",
					id: "bill-dec",
					payments: [
						{
							amount: 524.51,
							currency: "BRL",
							date: "2026-12-03",
							mode: "DEBITO_CONTA_CORRENTE",
							valueType: "VALOR_PAGAMENTO_FATURA_REALIZADO",
						},
					],
				},
				{
					dueDate: "2026-09-03",
					id: "bill-sep",
					payments: [
						{
							amount: 58.64,
							currency: "BRL",
							date: "2026-09-04",
							mode: "DEBITO_CONTA_CORRENTE",
							valueType: "VALOR_PAGAMENTO_FATURA_REALIZADO",
						},
					],
				},
			],
			creditCardId: "card-1",
		},
	];

	it("matches a bank-account PAYMENT outflow on exact date, amount and currency", () => {
		expect(
			matchBillPaymentCard(
				{ amount: -524.51, currency: "BRL", date: "2026-12-03", operation: "PAYMENT" },
				cards,
			),
		).toBe("card-1");
	});

	it("matches late payments by paymentDate rather than dueDate", () => {
		expect(
			matchBillPaymentCard(
				{ amount: -58.64, currency: "BRL", date: "2026-09-04", operation: "PAYMENT" },
				cards,
			),
		).toBe("card-1");
	});

	it("returns null for non-PAYMENT operations or inflows", () => {
		expect(
			matchBillPaymentCard(
				{ amount: -524.51, currency: "BRL", date: "2026-12-03", operation: "TRANSACTION" },
				cards,
			),
		).toBeNull();
		expect(
			matchBillPaymentCard(
				{ amount: 524.51, currency: "BRL", date: "2026-12-03", operation: "PAYMENT" },
				cards,
			),
		).toBeNull();
	});

	it("returns null when multiple cards match the same payment", () => {
		const ambiguous = [...cards, { ...cards[0]!, creditCardId: "card-2" }];
		expect(
			matchBillPaymentCard(
				{ amount: -524.51, currency: "BRL", date: "2026-12-03", operation: "PAYMENT" },
				ambiguous,
			),
		).toBeNull();
	});

	it("ignores non-realized payment value types and currency mismatches", () => {
		expect(
			matchBillPaymentCard(
				{ amount: -100, currency: "BRL", date: "2026-12-03", operation: "PAYMENT" },
				[
					{
						bills: [
							{
								dueDate: "2026-12-03",
								id: "b1",
								payments: [
									{ amount: 100, currency: "BRL", date: "2026-12-03", valueType: "OUTRO" },
								],
							},
						],
						creditCardId: "card-1",
					},
				],
			),
		).toBeNull();
		expect(
			matchBillPaymentCard(
				{ amount: -524.51, currency: "USD", date: "2026-12-03", operation: "PAYMENT" },
				cards,
			),
		).toBeNull();
	});
});
