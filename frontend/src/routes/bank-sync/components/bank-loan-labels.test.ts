import { describe, expect, test } from "bun:test";
import type { BankLoan } from "@/lib/api";
import { candidateLoans, portabilityNotice } from "./bank-loan-labels";

const rows = [
	{ id: "nubank", lender: "Nubank" },
	{ id: "mercado-pago", lender: "Mercado Pago" },
	{ id: "linked", lender: "Nubank" },
];

describe("candidate loans", () => {
	test("offers only the backend's candidates, most likely first", () => {
		expect(candidateLoans(["nubank"], rows).map(row => row.id)).toEqual(["nubank"]);
		expect(candidateLoans(["linked", "nubank"], rows, new Set(["linked"])).map(row => row.id)).toEqual([
			"nubank",
		]);
	});
	test("never offers an unrelated loan that happens to be registered", () => {
		const candidates = candidateLoans(["nubank"], rows);
		expect(candidates.some(row => row.lender === "Mercado Pago")).toBe(false);
		expect(candidateLoans([], rows)).toEqual([]);
	});
});

const closed: BankLoan = {
	candidateLoanIds: [],
	connectionId: "connection",
	contractNumber: "000123",
	currency: "BRL",
	id: "old",
	installmentAmount: null,
	institutionId: "bank",
	kind: "LOAN",
	loanId: null,
	name: "Empréstimo Pessoal Consignado",
	outstandingBalance: 0,
	paidInstallments: 10,
	payments: [],
	payroll: true,
	ported: false,
	principal: 7_735.02,
	reason: "ABANDONED",
	remainingInstallments: 86,
	settledOn: null,
	startDate: "2025-03-05",
	state: "PENDING",
	successor: { id: "new", loanId: null, name: "Empréstimo Pessoal Consignado", startDate: "2026-01-13" },
	totalInstallments: 96,
};
const successor: BankLoan = {
	...closed,
	contractNumber: "999888",
	id: "new",
	outstandingBalance: 9_500,
	paidInstallments: 0,
	reason: null,
	startDate: "2026-01-13",
	state: "PENDING",
	successor: null,
	totalInstallments: 96,
};

const noticeText = (...args: Parameters<typeof portabilityNotice>) => {
	const { after, before, label } = portabilityNotice(...args)!;
	return before + label + after;
};

describe("portability notice", () => {
	test("links to the loan once imported and to the contract card before that", () => {
		expect(portabilityNotice(closed, { ...successor, loanId: "loan-new" })).toMatchObject({
			label: "contrato 999888",
			target: { id: "loan-new", kind: "LOAN" },
		});
		expect(portabilityNotice(closed, successor)!.target).toEqual({ id: "new", kind: "CARD" });
	});
	test("has no link when the successor has no card on screen", () => {
		expect(portabilityNotice(closed, undefined)!.target).toBeNull();
		expect(portabilityNotice(closed, { ...successor, state: "IGNORED" })!.target).toBeNull();
	});
	test("identifies the successor by number, value and date when the product name repeats", () => {
		const notice = noticeText(closed, successor);
		expect(notice).toContain("Provável portabilidade para o contrato 999888");
		expect(notice).not.toContain("Empréstimo Pessoal Consignado");
		expect(notice).toContain("13/01/2026");
		expect(notice).toContain("Importe o contrato novo primeiro");
	});
	test("names the successor when it is not the same product", () => {
		const notice = noticeText(
			{ ...closed, name: "Contrato antigo" },
			{
				...successor,
				name: "Contrato novo",
			},
		);
		expect(notice).toBe(
			"Provável portabilidade para Contrato novo, contrato 999888 · R$\u00a07.735,02 em 96 parcelas · contratado em 13/01/2026. Importe o contrato novo primeiro para vinculá-lo.",
		);
	});
	test("does not ask to import a successor already in Zaimu", () => {
		expect(noticeText(closed, { ...successor, loanId: "loan-new" })).not.toContain("Importe");
	});
	test("falls back to the backend summary when the successor row is not loaded", () => {
		const notice = noticeText({ ...closed, name: "Contrato antigo" }, undefined);
		expect(notice).toBe(
			"Provável portabilidade para Empréstimo Pessoal Consignado, contratado em 13/01/2026. Importe o contrato novo primeiro para vinculá-lo.",
		);
	});
});
