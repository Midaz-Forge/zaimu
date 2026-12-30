import { requireUserId } from "~/modules/auth";
import { isAdminRole, isOwnerRole } from "~/modules/auth/roles";
import { HttpException } from "~/shared/errors";
import { db, queryFirst } from "~/shared/infra/sql";

export function assertAdminRole(role: string | undefined) {
	if (!isAdminRole(role)) throw new HttpException("Acesso administrativo necessário", 403);
}

export function assertOwnerRole(role: string | undefined) {
	if (!isOwnerRole(role)) throw new HttpException("Acesso do proprietário necessário", 403);
}

export async function requireRole(request: Request, assert: (role: string | undefined) => void) {
	const id = await requireUserId(request);
	const user = await queryFirst(
		db.sql.public.user
			.select("role")
			.where((fields, functions) => functions.eq(fields.id, id))
			.limit(1)
			.build(),
	);
	assert(user?.role);
	return id;
}

export function requireAdmin(request: Request) {
	return requireRole(request, assertAdminRole);
}

export function requireOwner(request: Request) {
	return requireRole(request, assertOwnerRole);
}
