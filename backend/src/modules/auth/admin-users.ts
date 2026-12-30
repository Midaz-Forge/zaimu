import {
	decodePaginationCursor,
	encodePaginationCursor,
	paginationFilterHash,
} from "~/shared/application/pagination-cursor";
import { HttpException } from "~/shared/errors";
import { queryRaw, withRawTransaction } from "~/shared/infra/sql";

export type ManagedReturnRole = "USER" | "ADMIN" | "OWNER";

export interface AdminUserSummary {
	createdAt: string;
	email: string;
	emailVerified: boolean;
	id: string;
	name: string;
	role: string;
}

interface AdminUserRow extends Record<string, unknown> {
	createdAt: Date;
	email: string;
	emailVerified: boolean;
	id: string;
	name: string;
	role: string;
}

interface AdminUsersCursor {
	email: string;
	id: string;
}

const isAdminUsersCursor = (value: unknown): value is AdminUsersCursor => {
	if (!value || typeof value !== "object") return false;
	const row = value as Record<string, unknown>;
	return (
		typeof row.email === "string" &&
		row.email.length > 0 &&
		typeof row.id === "string" &&
		row.id.length > 0
	);
};

const toSummary = (row: AdminUserRow): AdminUserSummary => ({
	createdAt: row.createdAt.toISOString(),
	email: row.email,
	emailVerified: row.emailVerified,
	id: row.id,
	name: row.name,
	role: row.role,
});

export interface AdminUsersFilter {
	limit?: number;
	role?: ManagedReturnRole;
	search?: string;
}

/** Lists registered users by email with optional name/email search and role filter. */
export async function listAdminUsers(filter: AdminUsersFilter, cursor?: string) {
	const search = filter.search?.trim() ?? "";
	const role = filter.role;
	const limit = filter.limit ?? 50;
	const hash = paginationFilterHash("admin-users", { role: role ?? null, search });
	const decoded = decodePaginationCursor(cursor, hash, isAdminUsersCursor);
	const conditions: string[] = [];
	const params: unknown[] = [];
	if (search) {
		params.push(search);
		conditions.push(
			`(strpos(lower("name"::text), lower($${params.length}::text)) > 0 OR strpos(lower("email"::text), lower($${params.length}::text)) > 0)`,
		);
	}
	if (role) {
		params.push(role);
		conditions.push(`"role"=$${params.length}`);
	}
	if (decoded) {
		params.push(decoded.email, decoded.id);
		conditions.push(
			`(lower("email") COLLATE "C","id" COLLATE "C") > ($${params.length - 1} COLLATE "C",$${params.length} COLLATE "C")`,
		);
	}
	params.push(limit + 1);
	const rows = await queryRaw<AdminUserRow>(
		`SELECT "id","name","email","role","emailVerified","createdAt" FROM "user" ${
			conditions.length ? `WHERE ${conditions.join(" AND ")}` : ""
		} ORDER BY lower("email") COLLATE "C","id" COLLATE "C" LIMIT $${params.length}`,
		params,
	);
	const hasMore = rows.length > limit;
	const pageRows = rows.slice(0, limit);
	const items = pageRows.map(toSummary);
	const last = pageRows.at(-1);
	return {
		hasMore,
		items,
		nextCursor:
			hasMore && last
				? encodePaginationCursor({
						filterHash: hash,
						value: { email: last.email.toLowerCase(), id: last.id },
					})
				: null,
	};
}

/** Changes a user's administrative role; the OWNER role itself is immutable here. */
export async function setAdminUserRole(targetId: string, role: "USER" | "ADMIN") {
	await withRawTransaction(async query => {
		const [target] = await query<{ id: string; role: string }>(
			`SELECT "id","role" FROM "user" WHERE "id"=$1 FOR UPDATE`,
			[targetId],
		);
		if (!target) throw new HttpException("Usuário não encontrado", 404);
		if (target.role === "OWNER")
			throw new HttpException("O papel do proprietário não pode ser alterado", 400);
		await query(`UPDATE "user" SET "role"=$2,"updatedAt"=now() WHERE "id"=$1`, [targetId, role]);
	});
}
