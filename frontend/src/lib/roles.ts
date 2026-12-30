/** OWNER is the system proprietor and keeps every administrative permission of ADMIN. */
export function isAdminRole(role: string | undefined | null): boolean {
	return role === "ADMIN" || role === "OWNER";
}

export function isOwnerRole(role: string | undefined | null): boolean {
	return role === "OWNER";
}

export function roleLabel(role: string): string {
	if (role === "OWNER") return "Proprietário";
	if (role === "ADMIN") return "Administrador";
	return "Usuário";
}
