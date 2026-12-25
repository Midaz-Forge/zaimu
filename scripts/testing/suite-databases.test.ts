import { expect, test } from "bun:test";
import { suiteDatabases } from "./suite-databases";

test("migrates once and clones the template only for suites that need the schema", async () => {
	const calls: string[] = [];
	const createSuiteDatabase = suiteDatabases("template", {
		create: async (name, template) => {
			calls.push(template ? `clone ${template} ${name}` : `create ${name}`);
		},
		migrate: async name => {
			calls.push(`migrate ${name}`);
		},
	});
	await createSuiteDatabase("empty", false);
	expect(calls).toEqual(["create empty"]);
	await createSuiteDatabase("first", true);
	await createSuiteDatabase("second", true);
	expect(calls).toEqual([
		"create empty",
		"create template",
		"migrate template",
		"clone template first",
		"clone template second",
	]);
});

test("a failed migration fails the suite instead of cloning a partial schema", async () => {
	const created: string[] = [];
	const createSuiteDatabase = suiteDatabases("template", {
		create: async name => {
			created.push(name);
		},
		migrate: async () => {
			throw new Error("migration failed");
		},
	});
	await expect(createSuiteDatabase("suite", true)).rejects.toThrow("migration failed");
	expect(created).toEqual(["template"]);
});
