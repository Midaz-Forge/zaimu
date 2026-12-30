export type UserRole = "USER" | "ADMIN" | "OWNER";

/** OWNER is the system proprietor and keeps every administrative permission of ADMIN. */
export function isAdminRole(role: string | undefined | null): boolean {
	return role === "ADMIN" || role === "OWNER";
}

export function isOwnerRole(role: string | undefined | null): boolean {
	return role === "OWNER";
}
