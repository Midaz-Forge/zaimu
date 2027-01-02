import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { Client } from "pg";
import { ownView, type ViewContext } from "~/modules/auth/view-context";
import { listTagRows } from "~/modules/tags/infra/elysia/TagsController";
import { closeDatabase, queryRaw } from "~/shared/infra/sql";
import { installContractFixture } from "../../../../../packages/sql/tests/contract-fixture";
import { requireFixtureUrl } from "../../../../../scripts/testing/fixture";
import { updateDebtShareMirror } from "../application/debt-share-mirror";
import { listTransactionsPage } from "../application/list-transactions-page";

const url = requireFixtureUrl("DATABASE_URL");
const owner = "dsm-owner",
	viewer = "dsm-viewer";
const sql = (path: string) => Bun.file(new URL(path, import.meta.url)).text();
const shared: ViewContext = {
	actorId: viewer,
	includeShared: true,
	key: `view:${owner}`,
	ownerIds: [owner, viewer],
};
type Item = Record<string, unknown> & {
	debtShare?: {
		accountId?: string | null;
		amount: number;
		eventId: string;
		mirror: boolean;
		ownerId: string;
		ownerName: string;
		sourceId: string;
		sourceType: string;
		tags?: string[];
	};
	id: string;
	tags?: string[];
};

const items = async (
	view: ViewContext = ownView(viewer),
	input: Parameters<typeof listTransactionsPage>[1] = {},
) => {
	const page = await listTransactionsPage(
		view.actorId,
		{ endDate: "2026-04-30", limit: 100, startDate: "2026-04-01", ...input },
		view,
	);
	// Raw rows keep NUMERIC as text so asset quantities are never rounded; compare the value.
	return (page.days.flatMap(day => day.transactions) as unknown as Item[]).map((item): Item => ({
		...item,
		amount: Number(item.amount),
	}));
};
const findItem = (rows: Item[], eventId: string) =>
	rows.find(row => row.id === eventId || row.debtShare?.eventId === eventId);

beforeAll(async () => {
	const client = new Client({ connectionString: url });
	await client.connect();
	await installContractFixture(
		client,
		await sql("../../../../../packages/sql/out/prisma/contract.json").then(text => JSON.parse(text)),
	);
	for (const extension of ["pgcrypto", "pg_trgm", "unaccent"])
		await client.query(`CREATE EXTENSION IF NOT EXISTS ${extension} WITH SCHEMA public`);
	const baseline = await sql(
		"../../../../../packages/sql/migrations/app/20261103T0015_native_format_baseline/custom-objects.ts",
	);
	for (const [, statement] of baseline.matchAll(
		/`(CREATE (?:OR REPLACE FUNCTION public\.(?!zaimu_|cuid2)\w+|VIEW public\."(?!CreditEntry"|CreditConsumption")\w+" AS)[\s\S]*?)`,\n\t\t"/g,
	))
		await client.query(statement!);
	await client.query(
		await sql(
			"../../../../../packages/sql/migrations/app/20261217T1421_drop_credit_purchase_fee_columns/credit-views.sql",
		),
	);
	await client.query(await sql("../../../../../packages/sql/scripts/account-transfer-guards.sql"));
	await client.query(await sql("../../../../../packages/sql/scripts/data-sharing.sql"));
	await client.end();
	for (const id of [owner, viewer])
		await queryRaw(
			`INSERT INTO "user" ("id","name","email","emailVerified","createdAt","updatedAt") VALUES ($1,$1,$2,true,now(),now())`,
			[id, `${id}@example.test`],
		);
	await queryRaw(
		`INSERT INTO "FinancialAccount" ("id","userId","name","type") VALUES
		 ('dsm-alice-account',$1,'Alice','CHECKING'),
		 ('dsm-alice-card-account',$1,'Cartão Alice','CREDIT_CARD'),
		 ('dsm-bob-account',$2,'Bob','CHECKING'),
		 ('dsm-bob-card-account',$2,'Cartão Bob','CREDIT_CARD')`,
		[owner, viewer],
	);
	await queryRaw(
		`INSERT INTO "CreditCard" ("id","financialAccountId","creditLimit","statementDay","dueDay") VALUES ('dsm-alice-card','dsm-alice-card-account',1000,20,27)`,
	);
	// The viewer's nickname for the other person replaces their account name wherever the debt names them.
	await queryRaw(
		`INSERT INTO "Contact" ("id","requesterId","recipientId","status","recipientAlias") VALUES ('dsm-contact',$1,$2,'ACCEPTED','Painho')`,
		[owner, viewer],
	);
	await queryRaw(
		`INSERT INTO "DebtConnection" ("id","requesterId","recipientId","contactId","status") VALUES ('dsm-connection',$1,$2,'dsm-contact','ACCEPTED')`,
		[owner, viewer],
	);
	await queryRaw(
		`INSERT INTO "DebtPerson" ("id","userId","name","normalizedName","contactId") VALUES ('dsm-person',$1,'Bob','bob','dsm-contact')`,
		[owner],
	);
	// Another debt of the owner without a connection: never mirrored to the viewer.
	await queryRaw(
		`INSERT INTO "DebtPerson" ("id","userId","name","normalizedName") VALUES ('dsm-local',$1,'Local','local')`,
		[owner],
	);
	await queryRaw(
		`INSERT INTO "Transaction" ("id","userId","amount","date","type","originFinancialAccountId","description") VALUES
		 ('dsm-tx-expense',$1,100,'2026-04-10','EXPENSE','dsm-alice-account','Compra rateada'),
		 ('dsm-tx-income',$1,50,'2026-04-11','INCOME','dsm-alice-account','Recebimento rateado'),
		 ('dsm-tx-local',$1,80,'2026-04-09','EXPENSE','dsm-alice-account','Só local'),
		 ('dsm-transfer-src',$1,30,'2026-04-14','TRANSFER','dsm-alice-account','Pix para Bob')`,
		[owner],
	);
	await queryRaw(
		`INSERT INTO "Transaction" ("id","userId","amount","date","type","destinationFinancialAccountId","counterpartTransactionId","counterpartFinancialAccountId","linkedByUserId","description") VALUES
		 ('dsm-transfer-own',$1,30,'2026-04-14','TRANSFER','dsm-bob-account','dsm-transfer-src','dsm-alice-account',$2,'Pix para Bob')`,
		[viewer, owner],
	);
	await queryRaw(
		`INSERT INTO "CreditPurchaseRecord" ("id","userId","creditCardId","description","purchaseDate","totalAmount") VALUES ('dsm-purchase',$1,'dsm-alice-card','Fone novo','2026-04-12',200)`,
		[owner],
	);
	await queryRaw(
		`INSERT INTO "CreditEntryReference" ("id","purchaseId") VALUES ('dsm-purchase-entry','dsm-purchase')`,
	);
	await queryRaw(
		`INSERT INTO "DebtEvent" ("id","debtPersonId","connectionId","createdByUserId","kind","amount","effect","date","description","currency") VALUES
		 ('dsm-e-expense','dsm-person','dsm-connection',$1,'TRANSACTION',40,40,'2026-04-10','Compra rateada','BRL'),
		 ('dsm-e-income','dsm-person','dsm-connection',$1,'TRANSACTION',20,-20,'2026-04-11','Recebimento rateado','BRL'),
		 ('dsm-e-purchase','dsm-person','dsm-connection',$1,'PURCHASE',50,50,'2026-04-12','Fone novo','BRL'),
		 ('dsm-e-loan','dsm-person','dsm-connection',$1,'LOAN',60,60,'2026-04-13','Empréstimo Banco','BRL'),
		 ('dsm-e-local','dsm-local',NULL,$1,'TRANSACTION',25,25,'2026-04-09','Só local','BRL'),
		 ('dsm-e-transfer','dsm-person','dsm-connection',$1,'TRANSACTION',30,30,'2026-04-14','Pix para Bob','BRL')`,
		[owner],
	);
	await queryRaw(
		`INSERT INTO "Loan" ("id","userId","lender","principalAmount","interestRate","totalInstallments","installmentAmount","dueDay","startDate","firstDueDate","debtEventId") VALUES
		 ('dsm-loan',$1,'Banco','300',0,3,100,10,'2026-04-13','2026-05-10','dsm-e-loan')`,
		[owner],
	);
	await queryRaw(
		`INSERT INTO "DebtTransactionLink" ("id","eventId","userId","transactionId","isCreator") VALUES
		 ('dsm-l-expense','dsm-e-expense',$1,'dsm-tx-expense',true),
		 ('dsm-l-income','dsm-e-income',$1,'dsm-tx-income',true),
		 ('dsm-l-local','dsm-e-local',$1,'dsm-tx-local',true),
		 ('dsm-l-transfer','dsm-e-transfer',$1,'dsm-transfer-src',true)`,
		[owner],
	);
	await queryRaw(
		`INSERT INTO "DebtPurchaseLink" ("id","eventId","userId","creditPurchaseId","isCreator") VALUES ('dsm-l-purchase','dsm-e-purchase',$1,'dsm-purchase-entry',true)`,
		[owner],
	);
});

afterAll(() => closeDatabase());

describe("debt share mirrors in the transactions list", () => {
	test("mirrors another user's transaction, purchase and loan at the viewer's debt share", async () => {
		const rows = await items();
		const expense = findItem(rows, "dsm-e-expense");
		expect(expense).toMatchObject({
			access: "OWNER",
			amount: 40,
			createdByUserId: owner,
			debtShare: {
				amount: 40,
				eventId: "dsm-e-expense",
				mirror: true,
				ownerId: owner,
				ownerName: "Painho",
				sourceId: "dsm-tx-expense",
				sourceType: "TRANSACTION",
			},
			debtSplitSummary: { ownerAmount: 0, participants: [{ amount: 40, debtPersonName: "Painho" }] },
			description: "Compra rateada",
			source: "FINANCIAL_ACCOUNT",
			type: "EXPENSE",
		});
		expect(expense).toMatchObject({ counterpartOwnerName: "Painho" });
		expect(await items(ownView(viewer), { search: "painho" })).toContainEqual(
			expect.objectContaining({ id: "dsm-e-expense" }),
		);
		expect(expense?.debtShare?.accountId).toBeUndefined();
		expect(expense).not.toHaveProperty("originFinancialAccountId");
		expect(findItem(rows, "dsm-e-income")).toMatchObject({ amount: 20, type: "INCOME" });
		expect(findItem(rows, "dsm-e-purchase")).toMatchObject({
			amount: 50,
			source: "CREDIT_CARD",
			type: "EXPENSE",
		});
		expect(findItem(rows, "dsm-e-loan")).toMatchObject({
			amount: 60,
			source: "LOAN",
			type: "EXPENSE",
		});
		// Unconnected debts and debts of the viewer's own ledger never mirror.
		expect(findItem(rows, "dsm-e-local")).toBeUndefined();
	});

	test("reuses the viewer's own side of a transfer between people instead of duplicating it", async () => {
		const rows = await items();
		const transfer = rows.find(row => row.id === "dsm-transfer-own");
		expect(transfer).toMatchObject({
			debtShare: {
				amount: 30,
				eventId: "dsm-e-transfer",
				mirror: false,
				ownerId: owner,
				ownerName: "Painho",
				sourceId: "dsm-transfer-src",
				sourceType: "TRANSACTION",
			},
			id: "dsm-transfer-own",
			type: "TRANSFER",
		});
		expect(transfer?.debtSplitSummary).toEqual({
			ownerAmount: 0,
			participants: [{ amount: 30, debtPersonName: "Painho" }],
		});
		expect(rows.filter(row => row.id === "dsm-e-transfer")).toEqual([]);
	});

	test("does not repeat a source record that the selected view already shows", async () => {
		await queryRaw(
			`INSERT INTO "DataShare" ("id","ownerId","recipientId","contactId","status") VALUES ('dsm-share',$1,$2,'dsm-contact','ACCEPTED')`,
			[owner, viewer],
		);
		await queryRaw(
			`INSERT INTO "DataShareRule" ("id","shareId","scope","permission","entityType","entityId") VALUES ('dsm-rule','dsm-share','ENTITY','VIEW','FINANCIAL_ACCOUNT','dsm-alice-account')`,
		);
		try {
			const sharedRows = await items(shared);
			expect(sharedRows.find(row => row.id === "dsm-tx-expense")).toMatchObject({
				access: "VIEW",
				ownerId: owner,
			});
			expect(sharedRows.find(row => row.id === "dsm-e-expense")).toBeUndefined();
			// The viewer's own view still mirrors it.
			expect(findItem(await items(), "dsm-e-expense")).toBeDefined();
		} finally {
			await queryRaw(`DELETE FROM "DataShare" WHERE "id"='dsm-share'`);
		}
	});

	test("saves the viewer's own account and tags without changing the source or its balances", async () => {
		await updateDebtShareMirror({
			actorId: viewer,
			eventId: "dsm-e-expense",
			financialAccountId: "dsm-bob-account",
			tags: [" Painho ", "painho", "Alimentação"],
		});
		const rows = await items(ownView(viewer));
		const expense = findItem(rows, "dsm-e-expense");
		expect(expense).toMatchObject({
			debtShare: { accountId: "dsm-bob-account", mirror: true },
			originFinancialAccountId: "dsm-bob-account",
			originName: "Bob",
			tags: ["Alimentação", "Painho"],
		});
		expect(expense).not.toHaveProperty("destinationName");
		expect(expense?.date).toEqual(new Date("2026-04-10T00:00:00.000Z"));
		expect(await items(ownView(viewer), { financialAccountId: "dsm-bob-account" })).toContainEqual(
			expect.objectContaining({ id: "dsm-e-expense" }),
		);
		expect(await items(ownView(viewer), { tag: "Painho" })).toContainEqual(
			expect.objectContaining({ id: "dsm-e-expense" }),
		);
		expect(await items(ownView(viewer), { search: "painho" })).toContainEqual(
			expect.objectContaining({ id: "dsm-e-expense" }),
		);
		const ownerRows = await items(ownView(owner));
		expect(findItem(ownerRows, "dsm-e-expense")).toBeUndefined();
		const ownerAccount = await queryRaw<{ name: string | null }>(
			`SELECT "name" FROM "FinancialAccount" WHERE "id"='dsm-alice-account'`,
		);
		expect(ownerAccount[0]?.name).toBe("Alice");
		expect((await listTagRows(ownView(viewer), "", undefined, 50)).map(row => row.name)).toEqual(
			expect.arrayContaining(["Alimentação", "Painho"]),
		);
		expect((await listTagRows(ownView(owner), "", undefined, 50)).map(row => row.name)).not.toContain(
			"Painho",
		);

		await updateDebtShareMirror({ actorId: viewer, eventId: "dsm-e-expense", tags: [] });
		expect(findItem(await items(), "dsm-e-expense")?.debtShare?.accountId).toBe("dsm-bob-account");
		await updateDebtShareMirror({ actorId: viewer, eventId: "dsm-e-expense", financialAccountId: null });
		const cleared = findItem(await items(), "dsm-e-expense");
		expect(cleared?.debtShare?.accountId).toBeUndefined();
		expect(cleared?.tags).toEqual([]);
		expect(await queryRaw(`SELECT 1 FROM "DebtEventPreference" WHERE "userId"=$1`, [viewer])).toEqual([]);
	});

	test("refuses an account that is not the viewer's, a non-balance account and a non-mirror event", async () => {
		await expect(
			updateDebtShareMirror({
				actorId: viewer,
				eventId: "dsm-e-expense",
				financialAccountId: "dsm-alice-account",
			}),
		).rejects.toThrow("Conta financeira não encontrada");
		await expect(
			updateDebtShareMirror({
				actorId: viewer,
				eventId: "dsm-e-expense",
				financialAccountId: "dsm-bob-card-account",
			}),
		).rejects.toThrow("conta de saldo");
		await expect(
			updateDebtShareMirror({ actorId: viewer, eventId: "dsm-e-local", tags: ["x"] }),
		).rejects.toThrow("Dívida não encontrada");
		await expect(
			updateDebtShareMirror({ actorId: viewer, eventId: "dsm-e-transfer", tags: ["x"] }),
		).rejects.toThrow("Dívida não encontrada");
		await expect(
			updateDebtShareMirror({ actorId: owner, eventId: "dsm-e-expense", tags: ["x"] }),
		).rejects.toThrow("Dívida não encontrada");
	});
});
