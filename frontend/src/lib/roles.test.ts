import { expect, test } from "bun:test";
import { isAdminRole, isOwnerRole, roleLabel } from "./roles";

test("OWNER and ADMIN can access administration", () => {
	expect(isAdminRole("OWNER")).toBe(true);
	expect(isAdminRole("ADMIN")).toBe(true);
	for (const role of [undefined, null, "", "USER", "admin", "owner"]) expect(isAdminRole(role)).toBe(false);
});

test("only OWNER manages roles", () => {
	expect(isOwnerRole("OWNER")).toBe(true);
	for (const role of [undefined, null, "", "USER", "ADMIN", "owner"]) expect(isOwnerRole(role)).toBe(false);
});

test("labels every role for display", () => {
	expect(roleLabel("OWNER")).toBe("Proprietário");
	expect(roleLabel("ADMIN")).toBe("Administrador");
	expect(roleLabel("USER")).toBe("Usuário");
	expect(roleLabel("OTHER")).toBe("Usuário");
});
