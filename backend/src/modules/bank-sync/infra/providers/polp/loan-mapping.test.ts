import { expect, test } from "bun:test";
import { mapLoan, mapLoanPayments } from "./loan-mapping";
import { parseWebhookBody } from "./mapping";

const raw = {
	amortization_scheduled: "PRICE",
	contract_amount: "10000.0000",
	contract_date: "2025-01-05",
	contract_number: "123",
	currency: "BRL",
	due_date: "2033-02-10",
	first_instalment_due_date: "2025-02-10",
	id: "polp-id",
	instalment_periodicity: "MENSAL",
	interest_rates: [
		{ pre_fixed_rate: "0.239000", tax_periodicity: "AA", tax_type: "EFETIVA" },
		{ pre_fixed_rate: "0.018000", tax_periodicity: "AM", tax_type: "NOMINAL" },
	],
	ipoc_code: "ipoc",
	next_instalment_amount: "219.4000",
	payments: { contract_outstanding_balance: "9500.00", paid_instalments: 1, releases: null },
	product_name: "Consignado",
	product_sub_type: "CREDITO_PESSOAL_COM_CONSIGNACAO",
	scheduled_instalments: { paid_instalments: 1, total_number_of_instalments: 97 },
	settlement_date: null,
};

test("maps a payroll contract with its monthly rate and stable identity", () => {
	expect(mapLoan(raw, "LOAN")).toMatchObject({
		amortization: "PRICE",
		identity: "ipoc",
		installmentAmount: 219.4,
		monthlyRate: 1.8,
		outstandingBalance: 9500,
		paidInstallments: 1,
		payroll: true,
		periodMonths: 1,
		principal: 10_000,
		settledOn: null,
		totalInstallments: 97,
	});
});
test("converts the effective yearly rate only when no monthly one exists", () => {
	const loan = mapLoan({ ...raw, interest_rates: [raw.interest_rates[0]] }, "LOAN");
	expect(loan!.monthlyRate).toBeCloseTo(1.8018, 3);
});
test("a zeroed next installment is unknown, a zeroed balance is a fact", () => {
	const loan = mapLoan(
		{ ...raw, next_instalment_amount: "0.0000", payments: { contract_outstanding_balance: "0.00" } },
		"LOAN",
	);
	expect(loan).toMatchObject({ installmentAmount: null, outstandingBalance: 0 });
});
test("overdraft is not a loan contract", () => {
	expect(mapLoan({ ...raw, product_sub_type: "CHEQUE_ESPECIAL" }, "LOAN")).toBeNull();
});
test("reads fields still only present in the legacy contract object", () => {
	const { contract_amount, ...rest } = raw;
	expect(
		mapLoan({ ...rest, contract: { contract_amount }, contract_amount: null }, "LOAN")!.principal,
	).toBe(10_000);
});
test("one payment split by installment is a single payment, and no installment is settled twice", () => {
	expect(
		mapLoanPayments([
			{ instalmentId: "3", paidAmount: "50.10", paidDate: "2025-04-10", paymentId: "b" },
			{ instalmentId: "1", paidAmount: "50.10", paidDate: "2025-02-10", paymentId: "a" },
			{ instalmentId: "2", paidAmount: "50.20", paidDate: "2025-02-10", paymentId: "a" },
			{ instalmentId: "3", paidAmount: "1.00", paidDate: "2025-04-20", paymentId: "c" },
		]),
	).toEqual([
		{ amount: 100.3, date: "2025-02-10", id: "a", installments: 2 },
		{ amount: 50.1, date: "2025-04-10", id: "b", installments: 1 },
		{ amount: 1, date: "2025-04-20", id: "c", installments: 0 },
	]);
});
test("loan webhooks are actionable", () => {
	for (const event of ["loans", "financings"])
		expect(parseWebhookBody({ event, resource: "consents", resource_id: "consent" })).toMatchObject({
			kind: event,
			resourceId: "consent",
		});
});
