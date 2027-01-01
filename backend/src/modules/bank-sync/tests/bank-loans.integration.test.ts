import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { bankDueDates } from "@zaimu/finance/loan-bank";
import { loanContractSummary } from "@zaimu/finance/loan-contract";
import { createEventEnvelope } from "~/shared/application/events";
import { requireFixtureUrl } from "../../../../../scripts/testing/fixture";
import type { LoanResolution } from "../application/loans";

const url = requireFixtureUrl("BANK_SYNC_TEST_URL");
const originalFetch = globalThis.fetch;
let sql: typeof import("~/shared/infra/sql");
let sync: typeof import("../application/sync");
let loans: typeof import("../application/loans");
let contracts: typeof import("~/modules/loans/application/loan-contracts");
let listBankLoans: typeof import("../application/loan-reviews").listBankLoans;
let handleBankSyncSignal: typeof import("../application/signals").handleBankSyncSignal;

interface Release {
	id: string;
	date: string;
	amount: number;
}
interface Contract {
	id: string;
	payroll?: boolean;
	principal?: number;
	start?: string;
	first?: string;
	total?: number;
	paid?: number;
	installment?: number;
	/** Percent per month. */
	rate?: number;
	balance?: number;
	settled?: string;
	releases?: Release[];
}
/** Interest-free by default, so every expected amount can be read off the contract. */
const contract = (input: Contract) => {
	const { first = "2026-02-10", principal = 1000, releases = [], start = "2026-01-10", total = 10 } = input;
	const paid = input.paid ?? releases.length;
	return {
		amortization_scheduled: "PRICE",
		contract_amount: principal.toFixed(4),
		contract_date: start,
		contract_number: input.id,
		currency: "BRL",
		due_date: bankDueDates(first, total, 1).at(-1),
		first_instalment_due_date: first,
		id: `polp-${input.id}`,
		instalment_periodicity: "MENSAL",
		interest_rates: input.rate
			? [{ pre_fixed_rate: (input.rate / 100).toFixed(6), tax_periodicity: "AM" }]
			: [],
		ipoc_code: `ipoc-${input.id}`,
		next_instalment_amount: (input.installment ?? principal / total).toFixed(4),
		payments: {
			contract_outstanding_balance: (input.balance ?? principal - (principal / total) * paid).toFixed(
				2,
			),
			paid_instalments: paid,
			releases: releases.map(release => ({
				instalmentId: `installment-${release.id}`,
				paidAmount: release.amount.toFixed(4),
				paidDate: release.date,
				paymentId: release.id,
			})),
		},
		product_name: `Contrato ${input.id}`,
		product_sub_type: input.payroll
			? "CREDITO_PESSOAL_COM_CONSIGNACAO"
			: "CREDITO_PESSOAL_SEM_CONSIGNACAO",
		scheduled_instalments: { paid_instalments: paid, total_number_of_instalments: total },
		settlement_date: input.settled ?? null,
	};
};
let bank: ReturnType<typeof contract>[] = [];
const run = async () => {
	const { runId } = await sync.startSync("owner", true);
	await sync.handleBankSyncSync(
		createEventEnvelope({
			aggregateId: runId!,
			aggregateType: "bankSync",
			correlationId: runId!,
			eventType: "command.bank-sync-sync",
			payload: { runId, userId: "owner" },
			userIds: ["owner"],
		}),
	);
	const [result] = await sql.queryRaw<{
		status: string;
		errors: unknown[];
		imported: number;
		pending: number;
	}>('SELECT "status","errors","imported","pending" FROM "BankSyncRun" WHERE "id"=$1', [runId]);
	return result!;
};
const row = async (id: string) => (await listBankLoans("owner")).find(entry => entry.contractNumber === id)!;
const book = async (id: string) => contracts.loadLoanBook("owner", (await row(id)).loanId!);
const resolve = async (id: string, choice: LoanResolution) => {
	const target = await row(id);
	await sql.withRawTransaction(() => loans.resolveBankLoan("owner", target.id, choice));
};
const expense = (id: string, date: string, amount: number) =>
	sql.executeRaw(
		`INSERT INTO "Transaction" ("id","userId","type","amount","currency","bookingCurrency","date","description","originFinancialAccountId","updatedAt") VALUES ($1,'owner','EXPENSE',$2,'BRL','BRL',$3::date,'Débito parcela','account',now())`,
		[id, amount, date],
	);
const localLoan = (
	changes: { principalAmount?: number; startDate?: string; totalInstallments?: number } = {},
) =>
	sql.withRawTransaction(() =>
		contracts.insertLoanBook("owner", "bank", {
			amortization: "PRICE",
			charges: [],
			currency: "BRL",
			discount: "PRESENT_VALUE",
			firstDueDate: "2026-02-10",
			graceInterest: "PAY",
			graceMonths: 0,
			lateFinePercent: 0,
			lateMonthlyPercent: 0,
			principalAmount: 1000,
			rate: { fixedPeriod: "MONTHLY", fixedRate: 0 },
			startDate: "2026-01-10",
			totalInstallments: 10,
			...changes,
		}),
	);
const loanCount = async () =>
	Number((await sql.queryRaw<{ count: string }>('SELECT count(*)::text AS "count" FROM "Loan"'))[0]!.count);

describe("bank loans", () => {
	beforeAll(async () => {
		process.env.DATABASE_URL = url;
		process.env.POLP_API_CLIENT = "test-client";
		process.env.POLP_API_SECRET = "test-secret";
		process.env.REDIS_URL = requireFixtureUrl("CACHE_TEST_REDIS_URL");
		globalThis.fetch = (async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
			const target = new URL(String(input));
			// Everything but the bank goes through the runner's own guard, which blocks external hosts.
			if (target.hostname !== "api.polp.com.br") return originalFetch(input, init);
			const path = target.pathname.replace(/^\/api\/v2(\/sandbox)?/, "");
			if (path === "/consents/item")
				return Response.json({
					data: { id: "item", institution_id: "polp-bank", status: "AUTHORISED" },
				});
			if (path === "/institutions")
				return Response.json({ data: [{ id: "polp-bank", name: "Banco Teste" }], meta: {} });
			if (path === "/consents/item/loans") return Response.json({ data: bank, meta: {} });
			if (path === "/consents/item/accounts")
				return Response.json({ data: [{ currency: "BRL", id: "remote", number: "1" }], meta: {} });
			if (path === "/accounts/remote") return Response.json({ data: { balance: null } });
			if (path === "/accounts/remote/transactions") return Response.json({ data: [], meta: {} });
			if (path.startsWith("/consents/item/")) return Response.json({ data: [], meta: {} });
			throw new Error(`Unexpected outbound request blocked: ${path}`);
		}) as unknown as typeof fetch;
		sql = await import("~/shared/infra/sql");
		sync = await import("../application/sync");
		loans = await import("../application/loans");
		contracts = await import("~/modules/loans/application/loan-contracts");
		({ listBankLoans } = await import("../application/loan-reviews"));
		({ handleBankSyncSignal } = await import("../application/signals"));
		await sql.executeRaw(
			`INSERT INTO "Asset" ("code","kind","name","decimals") VALUES ('BRL','FIAT','Brazilian real',2) ON CONFLICT DO NOTHING`,
		);
		await sql.executeRaw(`INSERT INTO "user" ("id","email","name") VALUES ('owner','owner@example.test','Owner');
   INSERT INTO "FinancialInstitution" ("id","name","normalizedName","operatingCountryCodes","status","updatedAt") VALUES ('bank','Banco Teste','banco teste','{BR}','APPROVED',now());
   INSERT INTO "FinancialInstitutionProviderLink" ("id","provider","externalId","institutionId","name") VALUES ('link','POLP','polp-bank','bank','Banco Teste');
   INSERT INTO "FinancialAccount" ("id","userId","type","updatedAt") VALUES ('account','owner','CHECKING',now());
   INSERT INTO "FinancialAccountAsset" ("financialAccountId","assetCode","balance") VALUES ('account','BRL',0);
   INSERT INTO "Recurrence" ("id","userId","name","amount","unit","movement","startDate","destinationFinancialAccountId","updatedAt") VALUES ('salary','owner','Salário',5000,'MONTH','INCOME','2025-01-05','account',now());
   INSERT INTO "BankSyncConnection" ("id","userId","provider","externalId","institutionId","bankName","status","remoteAccounts") VALUES ('connection','owner','POLP','item','polp-bank','Banco Teste','AUTHORISED','[]');
   INSERT INTO "BankSyncBinding" ("id","connectionId","remoteAccountId","financialAccountId") VALUES ('binding','connection','remote','account');`);
	}, 120000);
	afterAll(async () => {
		globalThis.fetch = originalFetch;
		if (sql) await sql.closeDatabase();
	});
	beforeEach(async () => {
		bank = [];
		await sql.executeRaw(
			`DELETE FROM "BankSyncLoan"; DELETE FROM "Loan"; DELETE FROM "Transaction"; DELETE FROM "BankSyncRun";`,
		);
	});

	test("imports a contract, takes the statement entry as its payment and leaves the unexplained one pending", async () => {
		await expense("debit", "2026-02-11", 100);
		bank = [
			contract({
				id: "auto",
				releases: [
					{ amount: 100, date: "2026-02-10", id: "p1" },
					{ amount: 100, date: "2026-03-10", id: "p2" },
				],
			}),
		];
		expect(await run()).toMatchObject({ imported: 1 });
		const imported = await row("auto");
		expect(imported).toMatchObject({ reason: null, state: "LINKED" });
		expect(imported.payments).toMatchObject([{ date: "2026-03-10", id: "p2" }]);
		const [paid, ...rest] = (await book("auto")).receipts;
		expect(rest).toEqual([]);
		expect(paid).toMatchObject({ accountId: "account", amount: 100, transactionId: "debit" });

		// Reading the same data again changes nothing.
		const { revision } = await book("auto");
		await run();
		expect((await book("auto")).revision).toBe(revision);

		await sql.withRawTransaction(() => loans.resolveBankPayment("owner", imported.id, "p2", null));
		expect((await row("auto")).payments).toEqual([]);
		expect(loanContractSummary(await book("auto"))).toMatchObject({
			paidInstallments: 2,
			remainingPrincipal: 800,
			totalPaid: 200,
		});
	}, 60000);

	test("an installment paid in two releases keeps the remainder due and records the late charge", async () => {
		await expense("e1", "2026-02-10", 100);
		await expense("e2", "2026-03-10", 100);
		await expense("e3", "2026-04-10", 30);
		await expense("e4", "2026-04-15", 75);
		await expense("e5", "2026-05-10", 100);
		bank = [
			contract({
				balance: 600,
				id: "partial",
				paid: 4,
				releases: [
					{ amount: 100, date: "2026-02-10", id: "p1" },
					{ amount: 100, date: "2026-03-10", id: "p2" },
					{ amount: 30, date: "2026-04-10", id: "p3" },
					{ amount: 75, date: "2026-04-15", id: "p4" },
					{ amount: 100, date: "2026-05-10", id: "p5" },
				],
			}),
		];
		expect(await run()).toMatchObject({ imported: 1 });
		const imported = await row("partial");
		expect(imported).toMatchObject({ reason: null, state: "LINKED" });
		const receipts = (await book("partial")).receipts;
		expect(receipts).toHaveLength(5);
		const partial = receipts.find(receipt => receipt.amount === 30)!;
		expect(partial).toMatchObject({ lateCharges: 0 });
		expect(partial.allocations[0]).toMatchObject({ discount: 0, principal: 30 });
		const rest = receipts.find(receipt => receipt.amount === 75)!;
		expect(rest).toMatchObject({ lateCharges: 5 });
		expect(rest.allocations[0]).toMatchObject({ discount: 0, principal: 70 });
		expect(loanContractSummary(await book("partial"))).toMatchObject({
			paidInstallments: 4,
			remainingInstallments: 6,
			remainingPrincipal: 600,
			totalPaid: 405,
		});
	}, 60000);

	test("two possible statement entries are never chosen between", async () => {
		await expense("one", "2026-02-10", 100);
		await expense("two", "2026-02-11", 100);
		bank = [contract({ id: "twice", releases: [{ amount: 100, date: "2026-02-10", id: "p1" }] })];
		await run();
		expect((await row("twice")).payments[0]!.candidates.map(entry => entry.id).toSorted()).toEqual([
			"one",
			"two",
		]);
		const target = await row("twice");
		await sql.withRawTransaction(() => loans.resolveBankPayment("owner", target.id, "p1", "two"));
		expect((await book("twice")).receipts[0]).toMatchObject({ transactionId: "two" });
	}, 60000);

	test("links the user's own contract instead of duplicating it, and only asks when it merely resembles", async () => {
		const own = await localLoan();
		bank = [contract({ id: "own" })];
		await run();
		expect(await row("own")).toMatchObject({ loanId: own.loanId, state: "LINKED" });
		expect(await loanCount()).toBe(1);

		const similar = await localLoan({ principalAmount: 2050, startDate: "2026-01-20" });
		bank.push(contract({ id: "similar", principal: 2000 }));
		await run();
		expect(await row("similar")).toMatchObject({
			candidateLoanIds: [similar.loanId],
			reason: "AMBIGUOUS",
			state: "PENDING",
		});
		expect(await loanCount()).toBe(2);
		await resolve("similar", { action: "IMPORT", loanId: similar.loanId });
		expect((await row("similar")).loanId).toBe(similar.loanId);
		expect(loanContractSummary(await book("similar")).remainingPrincipal).toBe(2000);
	}, 60000);

	test("the bank's remaining installments replace the local ones", async () => {
		bank = [contract({ id: "diverges" })];
		await run();
		bank = [contract({ balance: 600, id: "diverges", installment: 100, paid: 4 })];
		await run();
		expect(loanContractSummary(await book("diverges"))).toMatchObject({
			remainingInstallments: 6,
			remainingPrincipal: 600,
			totalInstallments: 10,
		});
	}, 60000);

	test("an installment the contract confirms above the bank's quote replaces the quoted one", async () => {
		const terms = { first: "2026-02-20", id: "debited", installment: 111.9, rate: 2 };
		bank = [contract(terms)];
		await run();
		expect(loanContractSummary(await book("debited")).installmentAmount).toBe(111.9);
		const releases = ["2026-02-20", "2026-03-20", "2026-04-20"].map(date => ({
			amount: 112.06,
			date,
			id: `debit-${date}`,
		}));
		for (const release of releases) await expense(release.id, release.date, release.amount);
		bank = [contract({ ...terms, balance: 727, releases })];
		await run();
		const aligned = await book("debited");
		expect(loanContractSummary(aligned)).toMatchObject({
			installmentAmount: 112.06,
			remainingInstallments: 7,
		});
		expect(aligned.versions.at(-1)!.terms.nominalInstallment).toBe(112.06);
		const { revision } = aligned;
		await run();
		expect((await book("debited")).revision).toBe(revision);
	}, 60000);

	test("a payroll loan waits for the salary recurrence, which then pays what the bank confirmed", async () => {
		const releases = [
			{ amount: 100, date: "2026-02-20", id: "p1" },
			{ amount: 100, date: "2026-03-20", id: "p2" },
		];
		bank = [contract({ first: "2026-02-20", id: "payroll", payroll: true, releases })];
		expect(await run()).toMatchObject({ imported: 0, pending: 1 });
		expect(await row("payroll")).toMatchObject({ loanId: null, reason: "RECURRENCE", state: "PENDING" });
		expect(await loanCount()).toBe(0);
		await expect(resolve("payroll", { action: "IMPORT" })).rejects.toThrow("recorrência");
		expect(await loanCount()).toBe(0);

		await resolve("payroll", { action: "IMPORT", recurrenceId: "salary" });
		const imported = await book("payroll");
		// The January salary came before the first discount; later ones the bank has not confirmed are not posted.
		expect(imported.receipts.map(receipt => receipt.date)).toEqual(["2026-02-05", "2026-03-05"]);
		expect(imported.receipts.every(receipt => receipt.transactionId)).toBe(true);
		const { revision } = imported;
		await run();
		expect((await book("payroll")).revision).toBe(revision);
	}, 60000);

	test("a salary payment booked for another amount takes the bank's, with its expense", async () => {
		const input = {
			first: "2026-02-20",
			id: "real-debit",
			payroll: true,
			releases: [
				{ amount: 100, date: "2026-02-20", id: "p1" },
				{ amount: 100, date: "2026-03-20", id: "p2" },
			],
		};
		bank = [contract(input)];
		await run();
		await resolve("real-debit", { action: "IMPORT", recurrenceId: "salary" });
		bank = [
			contract({ ...input, releases: input.releases.map(release => ({ ...release, amount: 100.5 })) }),
		];
		await run();
		const { receipts, revision } = await book("real-debit");
		expect(receipts.map(receipt => [receipt.amount, receipt.accountAmount])).toEqual([
			[100.5, 100.5],
			[100.5, 100.5],
		]);
		const expenses = await sql.queryRaw<{ amount: string }>(
			`SELECT "amount"::text AS "amount" FROM "Transaction" WHERE "id"=ANY($1::text[])`,
			[receipts.map(receipt => receipt.transactionId)],
		);
		expect(expenses.map(row => Number(row.amount))).toEqual([100.5, 100.5]);
		expect(loanContractSummary(await book("real-debit")).paidInstallments).toBe(2);
		await run();
		expect((await book("real-debit")).revision).toBe(revision);
	}, 60000);

	test("a unique matching payroll contract is linked at once and only asks for the salary", async () => {
		const own = await localLoan();
		bank = [contract({ id: "payroll-own", payroll: true })];
		expect(await run()).toMatchObject({ imported: 0, pending: 1 });
		expect(await row("payroll-own")).toMatchObject({
			loanId: own.loanId,
			reason: "RECURRENCE",
			state: "PENDING",
		});
		expect(await loanCount()).toBe(1);

		// Another sync keeps it linked but does not post payments before the recurrence is chosen.
		const { revision } = await book("payroll-own");
		await run();
		expect((await book("payroll-own")).revision).toBe(revision);
		expect(await row("payroll-own")).toMatchObject({ loanId: own.loanId, reason: "RECURRENCE" });

		await resolve("payroll-own", { action: "IMPORT", recurrenceId: "salary" });
		expect(await row("payroll-own")).toMatchObject({
			loanId: own.loanId,
			reason: null,
			state: "LINKED",
		});
		expect(await loanCount()).toBe(1);
	}, 60000);

	test("a recent payroll payment waits for the salary instead of being booked twice", async () => {
		const day = (ago: number) => new Date(Date.now() - ago * 86400000).toISOString().slice(0, 10);
		const own = await localLoan();
		await sql.executeRaw(`UPDATE "Loan" SET "recurrenceId"='salary' WHERE "id"=$1`, [own.loanId]);
		bank = [
			contract({
				id: "recent",
				payroll: true,
				releases: [
					{ amount: 100, date: "2026-02-10", id: "old" },
					{ amount: 100, date: day(3), id: "new" },
				],
			}),
		];
		await run();
		expect((await book("recent")).receipts.map(receipt => receipt.date)).toEqual(["2026-02-10"]);
		expect(await row("recent")).toMatchObject({ payments: [], state: "LINKED" });
		expect(loanContractSummary(await book("recent")).remainingInstallments).toBe(9);
	}, 60000);

	test("a settled contract becomes paid history without inventing what was paid to close it", async () => {
		bank = [
			contract({
				balance: 0,
				id: "settled",
				paid: 10,
				payroll: true,
				releases: [{ amount: 100, date: "2026-02-10", id: "p1" }],
				settled: "2026-03-01",
			}),
		];
		expect(await run()).toMatchObject({ imported: 1, status: "COMPLETED" });
		expect(loanContractSummary(await book("settled"))).toMatchObject({
			remainingInstallments: 0,
			totalPaid: 100,
		});
		expect(await sql.queryRaw('SELECT "id" FROM "LoanPayment" WHERE "paidDate" IS NULL')).toEqual([]);
	}, 60000);

	test("a zeroed contract is suggested as ported and joins the one that replaced it", async () => {
		bank = [
			contract({
				balance: 0,
				id: "old",
				paid: 3,
				releases: [{ amount: 100, date: "2026-04-10", id: "p1" }],
			}),
			contract({ first: "2026-05-20", id: "new", principal: 700, start: "2026-04-20", total: 7 }),
		];
		await run();
		const [old, next] = [await row("old"), await row("new")];
		expect(old).toMatchObject({ loanId: null, reason: "ABANDONED", state: "PENDING" });
		expect(old.successor).toMatchObject({ id: next.id, loanId: next.loanId });
		await expect(resolve("new", { action: "PORTABILITY", successorLoanId: next.loanId })).rejects.toThrow(
			"ativo",
		);

		await resolve("old", { action: "PORTABILITY", successorLoanId: next.loanId });
		const [source, successor] = [await book("old"), await book("new")];
		expect(source.successorLoanId).toBe(successor.loanId);
		expect(successor.predecessorLoanId).toBe(source.loanId);
		expect(loanContractSummary(source)).toMatchObject({ remainingInstallments: 0, totalPaid: 100 });
		expect(await row("old")).toMatchObject({ ported: true, state: "LINKED" });
		await run();
		expect((await book("old")).revision).toBe(source.revision);
	}, 60000);

	test("ignored and deleted loans do not come back, a reversed payment stays reversed", async () => {
		bank = [contract({ id: "ignored" }), contract({ id: "deleted", principal: 3000 })];
		await run();
		await resolve("ignored", { action: "IGNORE" });
		await sql.executeRaw('DELETE FROM "Loan" WHERE "id"=$1', [(await row("deleted")).loanId]);
		await run();
		expect(await row("ignored")).toMatchObject({ loanId: null, state: "IGNORED" });
		expect(await row("deleted")).toMatchObject({ loanId: null, state: "IGNORED" });
		expect(await loanCount()).toBe(1);
		// The loan left behind by "ignore" is still the same contract.
		await resolve("ignored", { action: "REOPEN" });
		expect((await row("ignored")).state).toBe("LINKED");
		expect(await loanCount()).toBe(1);

		await expense("debit", "2026-02-10", 100);
		bank[0] = contract({ id: "ignored", releases: [{ amount: 100, date: "2026-02-10", id: "p1" }] });
		await run();
		const { reverseLoanReceipt } = await import("@zaimu/finance/loan-contract");
		const paid = await book("ignored");
		await sql.withRawTransaction(() =>
			contracts.saveLoanBook(
				"owner",
				reverseLoanReceipt(paid, paid.receipts[0]!.id, "undo", "2026-03-01", paid.revision),
			),
		);
		await run();
		expect((await book("ignored")).receipts).toHaveLength(2);
	}, 60000);

	test("a loans webhook reads only that connection's loans", async () => {
		bank = [contract({ id: "pushed" })];
		await handleBankSyncSignal(
			createEventEnvelope({
				aggregateId: "signal",
				aggregateType: "bankSync",
				correlationId: "signal",
				eventType: "command.bank-sync-signal",
				payload: {
					signal: { kind: "loans", provider: "POLP", resourceId: "item", window: null },
					userId: "owner",
				},
				userIds: ["owner"],
			}),
		);
		const [queued] = await sql.queryRaw<{ id: string }>(
			`SELECT "id" FROM "BankSyncRun" WHERE "status"='QUEUED'`,
		);
		await sync.handleBankSyncSync(
			createEventEnvelope({
				aggregateId: queued!.id,
				aggregateType: "bankSync",
				correlationId: queued!.id,
				eventType: "command.bank-sync-sync",
				payload: { runId: queued!.id, userId: "owner" },
				userIds: ["owner"],
			}),
		);
		expect(await sql.queryRaw('SELECT "status","processed","imported" FROM "BankSyncRun"')).toEqual([
			{ imported: 1, processed: 1, status: "COMPLETED" },
		]);
	}, 60000);
});
