import { expect, test } from "bun:test";
import { isAdminRole, isOwnerRole } from "./roles";

test("OWNER and ADMIN are administrative roles", () => {
	expect(isAdminRole("OWNER")).toBe(true);
	expect(isAdminRole("ADMIN")).toBe(true);
	for (const role of [undefined, null, "", "USER", "admin", "owner", "SUPERADMIN"])
		expect(isAdminRole(role)).toBe(false);
});

test("only the exact OWNER role manages administrative roles", () => {
	expect(isOwnerRole("OWNER")).toBe(true);
	for (const role of [undefined, null, "", "USER", "ADMIN", "owner", "ADMINOWNER"])
		expect(isOwnerRole(role)).toBe(false);
});
