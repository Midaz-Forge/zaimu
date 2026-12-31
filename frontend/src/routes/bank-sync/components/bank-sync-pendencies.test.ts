import { describe, expect, test } from "bun:test";
import type { BankLoan } from "@/lib/api";
import {
	connectionAwaitsUser,
	loanAwaitsUser,
	summarizeSyncPendencies,
	syncPendencyBreakdown,
	syncRunCardSummary,
	syncRunCounters,
} from "./bank-sync-pendencies";

const loan = (state: BankLoan["state"], payments = 0): Pick<BankLoan, "state" | "payments"> => ({
	payments: Array.from({ length: payments }, () => ({
		amount: 100,
		candidates: [],
		date: "2026-03-10",
		id: `p-${Math.random()}`,
	})),
	state,
});

describe("loanAwaitsUser", () => {
	test("a pending contract waits whether or not it has payments", () => {
		expect(loanAwaitsUser(loan("PENDING"))).toBe(true);
		expect(loanAwaitsUser(loan("PENDING", 1))).toBe(true);
	});

	test("a linked contract waits only while a payment has no account exit", () => {
		expect(loanAwaitsUser(loan("LINKED"))).toBe(false);
		expect(loanAwaitsUser(loan("LINKED", 1))).toBe(true);
	});

	test("an ignored contract waits only if it still has a payment without an account exit", () => {
		expect(loanAwaitsUser(loan("IGNORED"))).toBe(false);
		expect(loanAwaitsUser(loan("IGNORED", 1))).toBe(true);
	});
});

describe("connectionAwaitsUser", () => {
	test("authorized connections do not wait", () => {
		expect(connectionAwaitsUser({ status: "AUTHORISED" })).toBe(false);
		expect(connectionAwaitsUser({ status: "AUTHORIZED" })).toBe(false);
	});

	test("authorization pending, expired, rejected or revoked connections wait", () => {
		for (const status of [
			"AWAITING_AUTHORIZATION",
			"AUTHORIZATION_STARTED",
			"EXPIRED",
			"REJECTED",
			"REVOKED",
		])
			expect(connectionAwaitsUser({ status })).toBe(true);
	});
});

describe("summarizeSyncPendencies", () => {
	test("an empty state has no pendencies", () => {
		const summary = summarizeSyncPendencies({ connections: [], loans: [], reviews: [] });
		expect(summary).toEqual({
			connections: 0,
			errors: 0,
			loans: { contracts: 0, payments: 0 },
			reviews: { groups: 0, records: 0 },
			stores: 0,
			total: 0,
		});
		expect(syncPendencyBreakdown(summary)).toEqual([]);
	});

	test("counts every pending category and sums actionable entries", () => {
		const summary = summarizeSyncPendencies({
			connections: [
				{ status: "AUTHORISED" },
				{ status: "AWAITING_AUTHORIZATION" },
				{ status: "EXPIRED" },
			],
			errors: [{ message: "a" }, { message: "b" }],
			loans: [loan("PENDING"), loan("LINKED", 2), loan("LINKED"), loan("IGNORED", 1)],
			reviews: [{ count: 2 }, { count: 3 }],
			stores: 4,
		});
		expect(summary).toEqual({
			connections: 2,
			errors: 2,
			loans: { contracts: 3, payments: 3 },
			reviews: { groups: 2, records: 5 },
			stores: 4,
			total: 13,
		});
	});

	test("breakdown omits empty categories and pluralizes in Portuguese", () => {
		expect(
			syncPendencyBreakdown(
				summarizeSyncPendencies({
					connections: [{ status: "EXPIRED" }],
					loans: [loan("LINKED", 1)],
					reviews: [{ count: 1 }],
					stores: 1,
				}),
			),
		).toEqual([
			"1 revisão (1 registro)",
			"1 contrato de empréstimo (1 pagamento sem saída)",
			"1 conexão com autorização pendente",
			"1 loja sem identificação",
		]);
		expect(
			syncPendencyBreakdown(
				summarizeSyncPendencies({
					connections: [],
					errors: [{}],
					loans: [loan("PENDING", 2)],
					reviews: [{ count: 4 }],
					stores: 3,
				}),
			),
		).toEqual([
			"1 revisão (4 registros)",
			"1 contrato de empréstimo (2 pagamentos sem saída)",
			"1 falha na última busca",
			"3 lojas sem identificação",
		]);
	});
});

describe("syncRun summary lines", () => {
	test("full counters describe the run and its untouched total", () => {
		expect(syncRunCounters({ imported: 1, linked: 2, pending: 1, processed: 6 })).toBe(
			"6 registros consultados · 1 importado · 2 vinculados · 1 pendência · 2 sem alterações",
		);
	});

	test("the card line keeps only non-zero counters", () => {
		expect(syncRunCardSummary({ imported: 0, linked: 0, pending: 0, processed: 1429 })).toBe(
			"1.429 registros consultados · 1.429 sem alterações",
		);
		expect(syncRunCardSummary({ imported: 9, linked: 0, pending: 1, processed: 10 })).toBe(
			"10 registros consultados · 9 importados · 1 pendência",
		);
	});
});
