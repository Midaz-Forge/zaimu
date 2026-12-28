import { describe, expect, test } from "bun:test";
import { foreignCreatorId } from "./ownership";

describe("foreignCreatorId", () => {
	test("an entry the viewer created on another person's account is the viewer's", () => {
		expect(foreignCreatorId({ access: "EDIT", createdByUserId: "me", ownerId: "other" }, "me")).toBe("");
	});

	test("an entry another person created on the viewer's account is theirs", () => {
		expect(foreignCreatorId({ access: "OWNER", createdByUserId: "other", ownerId: "me" }, "me")).toBe(
			"other",
		);
	});

	test("an unknown creator falls back to the owner", () => {
		expect(foreignCreatorId({ access: "VIEW", ownerId: "other" }, "me")).toBe("other");
		expect(foreignCreatorId({ access: "OWNER", ownerId: "me" }, "me")).toBe("");
		expect(foreignCreatorId({})).toBe("");
	});
});
