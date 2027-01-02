import { queryRaw } from "~/shared/infra/sql";

/**
 * SQL fragments that resolve a DebtPerson display name. A person linked to a Contact shows that
 * contact's nickname for the person's own user side, falling back to the other account's name;
 * unlinked people keep their local name.
 */
export const debtPersonNameJoins = (alias: string) => {
	const contact = `dp_contact_${alias}`;
	const user = `dp_user_${alias}`;
	return `LEFT JOIN "Contact" "${contact}" ON "${contact}"."id"=${alias}."contactId"
 LEFT JOIN "user" "${user}" ON "${user}"."id"=CASE WHEN "${contact}"."requesterId"=${alias}."userId" THEN "${contact}"."recipientId" ELSE "${contact}"."requesterId" END`;
};

export const debtPersonNameExpression = (alias: string) => {
	const contact = `dp_contact_${alias}`;
	const user = `dp_user_${alias}`;
	return `CASE WHEN "${contact}"."id" IS NOT NULL THEN COALESCE(CASE WHEN "${contact}"."requesterId"=${alias}."userId" THEN "${contact}"."requesterAlias" ELSE "${contact}"."recipientAlias" END, "${user}"."name") ELSE ${alias}."name" END`;
};

/** Resolves the display names of the given people in one query. */
export async function resolveDebtPersonNames(personIds: readonly string[]): Promise<Map<string, string>> {
	const ids = [...new Set(personIds)];
	if (!ids.length) return new Map();
	const rows = await queryRaw<{ id: string; name: string }>(
		`SELECT dp."id", ${debtPersonNameExpression("dp")} AS "name"
		 FROM "DebtPerson" dp
		 ${debtPersonNameJoins("dp")}
		 WHERE dp."id"=ANY($1::varchar[])`,
		[ids],
	);
	return new Map(rows.map(row => [row.id, row.name]));
}

export async function resolveDebtPersonName(personId: string): Promise<string | undefined> {
	const names = await resolveDebtPersonNames([personId]);
	return names.get(personId);
}
