import { afterAll, beforeAll, expect, test } from "bun:test";
import { Client } from "pg";
import { closeDatabase, queryRaw } from "~/shared/infra/sql";
import { installContractFixture } from "../../../../../packages/sql/tests/contract-fixture";
import { requireFixtureUrl } from "../../../../../scripts/testing/fixture";
import {
	getImportedTransactionIds,
	getRejectedTransferPairs,
} from "../application/saved-transfer-suggestions";

const url = requireFixtureUrl("DATABASE_URL");
const user = "sts-user";

beforeAll(async () => {
	const client = new Client({ connectionString: url });
	await client.connect();
	await installContractFixture(
		client,
		await Bun.file(
			new URL("../../../../../packages/sql/out/prisma/contract.json", import.meta.url),
		).json(),
	);
	await client.end();
	await queryRaw(
		`INSERT INTO "user" ("id","name","email","emailVerified","createdAt","updatedAt") VALUES ($1,$1,'sts@example.test',true,now(),now())`,
		[user],
	);
	await queryRaw(
		`INSERT INTO "FinancialAccount" ("id","userId","name","type") VALUES ('sts-out',$1,'Saída','CHECKING'),('sts-in',$1,'Entrada','CHECKING')`,
		[user],
	);
	await queryRaw(
		`INSERT INTO "Transaction" ("id","userId","amount","originalAmount","bookingCurrency","currency","date","type","originFinancialAccountId","destinationFinancialAccountId") VALUES ('sts-o',$1,524,524,'BRL','BRL','2026-12-03','EXPENSE','sts-out',NULL),('sts-i',$1,524,524,'BRL','BRL','2026-12-03','INCOME',NULL,'sts-in'),('sts-manual',$1,524,524,'BRL','BRL','2026-12-03','INCOME',NULL,'sts-in')`,
		[user],
	);
	await queryRaw(
		`INSERT INTO "TransactionExternalReference" ("financialAccountId","externalId","transactionId") VALUES ('sts-out','out-1','sts-o'),('sts-in','in-1','sts-i')`,
	);
});
afterAll(() => closeDatabase());

test("only movements with an external id count as imported", async () => {
	expect(await getImportedTransactionIds(["sts-o", "sts-i", "sts-manual"])).toEqual(
		new Set(["sts-o", "sts-i"]),
	);
});

test("a pair refused during statement review stays refused once both sides are saved", async () => {
	expect(await getRejectedTransferPairs(user)).toEqual(new Set());
	await queryRaw(
		`INSERT INTO "TransactionImportTransferSuggestionRejection" ("userId","outgoingFinancialAccountId","outgoingExternalId","incomingFinancialAccountId","incomingExternalId") VALUES ($1,'sts-out','out-1','sts-in','in-1')`,
		[user],
	);
	expect(await getRejectedTransferPairs(user)).toEqual(new Set(["sts-i:sts-o"]));
});
