import { queryRaw } from "~/shared/infra/sql";

/** Pending statement imports are reviewed per account, under this id prefix plus the account id. */
export const accountImportPrefix = "account:";

export function accountDisplayName(
	imports: { accountName: string | null; institutionName: string | null }[],
) {
	const [{ accountName, institutionName }] = imports;
	const account = accountName?.trim() ?? "";
	if (!institutionName) return account || "Conta";
	return !account || account.toLocaleLowerCase("pt-BR") === institutionName.toLocaleLowerCase("pt-BR")
		? institutionName
		: `${institutionName} · ${account}`;
}

/**
 * The user's pending statement imports, one row per account, fewest pending items first and the most
 * recently imported first among equals. `financialAccountIds` narrows them to those accounts.
 */
export async function pendingTransactionImportSummaries(
	userId: string,
	financialAccountIds?: readonly string[],
) {
	const rows = await queryRaw<
		{
			accountName: string | null;
			createdAt: Date;
			financialAccountId: string;
			firstDate: string | null;
			institutionName: string | null;
			lastDate: string | null;
			pendingItemCount: number;
		} & Record<string, unknown>
	>(
		`SELECT import."financialAccountId", account."name" AS "accountName", COALESCE(account."institutionAlias", institution."name") AS "institutionName",
		        max(import."createdAt") AS "createdAt", count(item."id")::integer AS "pendingItemCount",
		        to_char(min(item."date"), 'YYYY-MM-DD') AS "firstDate",
		        to_char(max(item."date"), 'YYYY-MM-DD') AS "lastDate"
		 FROM "TransactionImport" import
		 JOIN "FinancialAccount" account ON account."id" = import."financialAccountId"
		 LEFT JOIN "FinancialInstitution" institution ON institution."id" = account."institutionId"
		 LEFT JOIN "TransactionImportItem" item ON item."transactionImportId" = import."id"
		 WHERE import."userId" = $1 AND import."status" = 'PENDING'${financialAccountIds ? ` AND import."financialAccountId" = ANY($2)` : ""}
		 GROUP BY import."financialAccountId", account."name", account."institutionAlias", institution."name"
		 ORDER BY "pendingItemCount" ASC, max(import."createdAt") DESC`,
		financialAccountIds ? [userId, [...financialAccountIds]] : [userId],
	);
	return rows.map(row => {
		const name = accountDisplayName([row]);
		return {
			accountName: name,
			createdAt: row.createdAt,
			fileName: name,
			financialAccountId: row.financialAccountId,
			firstDate: row.firstDate,
			id: `${accountImportPrefix}${row.financialAccountId}`,
			lastDate: row.lastDate,
			pendingItemCount: row.pendingItemCount,
		};
	});
}
