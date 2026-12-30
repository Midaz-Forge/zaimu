import { expect, test } from "bun:test";
import { assertAdminRole, assertOwnerRole } from "./admin-access";

test("administration accepts ADMIN and OWNER roles only", () => {
	expect(() => assertAdminRole("ADMIN")).not.toThrow();
	expect(() => assertAdminRole("OWNER")).not.toThrow();
	for (const role of [undefined, "USER", "admin", "owner", "SUPERADMIN", ""])
		expect(() => assertAdminRole(role)).toThrow();
});

test("role management accepts the exact OWNER role only", () => {
	expect(() => assertOwnerRole("OWNER")).not.toThrow();
	for (const role of [undefined, "USER", "ADMIN", "owner", "SUPERADMIN", ""])
		expect(() => assertOwnerRole(role)).toThrow();
});
