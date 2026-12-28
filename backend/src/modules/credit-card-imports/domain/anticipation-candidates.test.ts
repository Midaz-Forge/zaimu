import { describe, expect, it } from "bun:test";
import { distributePurchaseCents } from "@zaimu/finance/credit-purchase";
import { withImportedAnticipation } from "@zaimu/finance/imported-anticipation";
import { selectAnticipationCandidates } from "./anticipation-candidates";

function statementDatesFrom(startYear: number, startMonth: number, count: number) {
	return Array.from({ length: count }, (_, index) => {
		const date = new Date(Date.UTC(startYear, startMonth - 1 + index, 13));
		return { statementDate: date.toISOString().slice(0, 10) };
	});
}

describe("selectAnticipationCandidates", () => {
	it("excludes old purchases with fewer remaining installments than anticipated and keeps the unique remaining-sum match", () => {
		const parts = distributePurchaseCents(80_000, 18).map((amountCents, index) => ({
			amountCents,
			number: index + 1,
		}));
		const item = {
			description: withImportedAnticipation("Antecipação - MERCADOLIVRE*MERCADOLIVRE", parts),
			purchaseDate: "2026-01-18",
		};

		const candidates = [
			{
				description: "Samsung Galaxy Buds3 Pro",
				id: "buds",
				installmentAmountsCents: distributePurchaseCents(104_900, 21),
				installmentStatementDates: statementDatesFrom(2025, 9, 21),
				installments: 21,
				purchaseDate: "2025-08-18",
				totalAmount: 1049,
			},
			{
				description: "DualSense edição de 30 anos",
				id: "dualsense",
				installmentAmountsCents: distributePurchaseCents(120_204, 18),
				installmentStatementDates: statementDatesFrom(2024, 11, 18),
				installments: 18,
				purchaseDate: "2024-10-09",
				totalAmount: 1202.04,
			},
			{
				currentInstallment: 1,
				description: "MERCADOLIVRE*MERCADOLIVRE",
				id: "pending:ml-18x",
				installments: 18,
				purchaseDate: "2026-01-18",
				totalAmount: 800,
			},
		];

		const result = selectAnticipationCandidates(item, candidates, {
			hasCompanionRefundCredit: true,
			statementDate: "2026-02-13",
		});
		expect(result.isStrongMatch).toBe(true);
		expect(result.candidates.map(c => c.id)).toEqual(["pending:ml-18x"]);
	});

	it("excludes a 2-year-old purchase in fewer than 12x when 17 installments are anticipated", () => {
		const parts = Array.from({ length: 17 }, (_, index) => ({
			amountCents: 4452,
			number: index + 2,
		}));
		const item = {
			description: withImportedAnticipation("Antecipação - LOJA", parts),
			purchaseDate: "2026-01-18",
		};

		const oldPurchase = {
			description: "Compra antiga",
			id: "old-10x",
			installments: 10,
			purchaseDate: "2024-01-15",
			totalAmount: 756.84,
		};

		const result = selectAnticipationCandidates(item, [oldPurchase], "2026-02-13");
		expect(result.candidates).toEqual([]);
		expect(result.isStrongMatch).toBe(false);
	});

	it("discards non-remaining-sum candidates only when completing a refund with a companion credit", () => {
		const parts = Array.from({ length: 10 }, (_, index) => ({
			amountCents: 5000,
			number: index + 2,
		}));
		const item = {
			description: withImportedAnticipation("Antecipação - LOJA", parts),
			purchaseDate: "2026-01-10",
		};

		const exactRemaining = {
			description: "Compra exata",
			id: "exact-remaining",
			installmentAmountsCents: Array.from({ length: 11 }, () => 5020),
			installmentStatementDates: statementDatesFrom(2026, 2, 11),
			installments: 11,
			purchaseDate: "2026-01-10",
			totalAmount: 552.2,
		};
		const longerPlan = {
			description: "Compra mais longa",
			id: "longer-plan",
			installmentAmountsCents: Array.from({ length: 20 }, () => 5000),
			installmentStatementDates: statementDatesFrom(2026, 2, 20),
			installments: 20,
			purchaseDate: "2026-01-05",
			totalAmount: 1000,
		};

		const refundResult = selectAnticipationCandidates(item, [longerPlan, exactRemaining], {
			hasCompanionRefundCredit: true,
			statementDate: "2026-02-13",
		});
		expect(refundResult.isStrongMatch).toBe(true);
		expect(refundResult.candidates.map(c => c.id)).toEqual(["exact-remaining"]);

		// Without a companion refund credit, both have compatible installment amounts and enough remaining installments.
		const standaloneResult = selectAnticipationCandidates(item, [longerPlan, exactRemaining], {
			hasCompanionRefundCredit: false,
			statementDate: "2026-02-13",
		});
		expect(standaloneResult.isStrongMatch).toBe(true);
		expect(standaloneResult.candidates.map(c => c.id)).toEqual(["longer-plan", "exact-remaining"]);
	});

	it("prefers matching installment amounts over coincidental sum matches on standalone anticipations", () => {
		const parts = Array.from({ length: 4 }, (_, index) => ({
			amountCents: 5000,
			number: index + 2,
		}));
		const item = {
			description: withImportedAnticipation("Antecipação - LOJA", parts),
			purchaseDate: "2026-01-10",
		};

		const sameInstallmentAmount = {
			description: "Parcela de 50",
			id: "same-installment",
			installmentAmountsCents: Array.from({ length: 12 }, () => 5000),
			installmentStatementDates: statementDatesFrom(2026, 2, 12),
			installments: 12,
			purchaseDate: "2026-01-10",
			totalAmount: 600,
		};
		const coincidentalSum = {
			description: "Parcela de 100 (2x100 = 200)",
			id: "coincidental-sum",
			installmentAmountsCents: Array.from({ length: 10 }, () => 10_000),
			installmentStatementDates: statementDatesFrom(2026, 2, 10),
			installments: 10,
			purchaseDate: "2026-01-10",
			totalAmount: 1000,
		};

		const result = selectAnticipationCandidates(item, [coincidentalSum, sameInstallmentAmount], {
			hasCompanionRefundCredit: false,
			statementDate: "2026-02-13",
		});
		expect(result.isStrongMatch).toBe(true);
		expect(result.candidates.map(c => c.id)).toEqual(["same-installment"]);
	});

	it("excludes settled purchases", () => {
		const parts = Array.from({ length: 5 }, (_, index) => ({
			amountCents: 10_000,
			number: index + 1,
		}));
		const item = {
			description: withImportedAnticipation("Antecipação - LOJA", parts),
			purchaseDate: "2026-01-10",
		};

		const settled = {
			description: "Compra quitada",
			id: "settled",
			installmentAmountsCents: Array.from({ length: 5 }, () => 10_000),
			installmentStatementDates: statementDatesFrom(2026, 2, 5),
			installments: 5,
			isSettled: true,
			purchaseDate: "2026-01-10",
			totalAmount: 500,
		};

		const result = selectAnticipationCandidates(item, [settled], "2026-02-13");
		expect(result.candidates).toEqual([]);
	});
});
