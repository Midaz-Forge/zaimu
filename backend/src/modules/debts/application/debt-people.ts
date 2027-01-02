import { HttpException } from "~/shared/errors";
import { db, executeStatement, queryFirst, queryRaw } from "~/shared/infra/sql";
import { normalizeDebtPersonName } from "./debt-ledger";
import { debtPersonNameExpression, debtPersonNameJoins } from "./debt-person-name";

interface DebtPersonRow {
	[key: string]: unknown;
	contactId: string | null;
	displayName: string;
	hiddenAt: Date | null;
	id: string;
	name: string;
	normalizedName: string;
	userId: string;
}

async function listOwnedPeople(userId: string) {
	return queryRaw<DebtPersonRow>(
		`SELECT dp."id",dp."userId",dp."name",dp."normalizedName",dp."contactId",dp."hiddenAt",
			${debtPersonNameExpression("dp")} AS "displayName"
		FROM "DebtPerson" dp
		${debtPersonNameJoins("dp")}
		WHERE dp."userId"=$1
		ORDER BY ${debtPersonNameExpression("dp")},dp."id"`,
		[userId],
	);
}

export async function findOrCreatePerson(userId: string, name: string) {
	const displayName = name.trim().replace(/\s+/g, " ");
	if (!displayName) throw new HttpException("Informe o nome da pessoa", 400);
	const normalizedName = normalizeDebtPersonName(displayName);
	const existing = (await listOwnedPeople(userId)).find(
		person =>
			person.normalizedName === normalizedName ||
			normalizeDebtPersonName(person.displayName) === normalizedName,
	);
	if (existing) {
		if (existing.hiddenAt) {
			await executeStatement(
				db.sql.public.DebtPerson.update({ hiddenAt: null, updatedAt: new Date() })
					.where((fields, functions) => functions.eq(fields.id, existing.id))
					.build(),
			);
		}
		return { ...existing, hiddenAt: null, name: existing.displayName };
	}
	const person = await queryFirst(
		db.sql.public.DebtPerson.insert([{ name: displayName, normalizedName, userId }])
			.returning("id", "name", "normalizedName", "contactId", "hiddenAt")
			.build(),
	);
	if (!person) throw new HttpException("Pessoa não criada", 500);
	return { ...person, displayName: person.name };
}

export async function listDebtPeople(userId: string) {
	const people = await listOwnedPeople(userId);
	return people
		.filter(person => !person.hiddenAt)
		.map(person => ({ id: person.id, name: person.displayName }));
}
