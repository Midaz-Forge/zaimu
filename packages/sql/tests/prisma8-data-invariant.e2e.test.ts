import { afterAll, expect, test } from "bun:test";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { Client } from "pg";
import { requireFixtureUrl } from "../../../scripts/testing/fixture";

const root = join(import.meta.dir, "..");
const fixtureUrl = requireFixtureUrl("DATABASE_TEST_URL");
const base = new URL(fixtureUrl).pathname.slice(1);
const name = `${base}_invariant`;
const url = (() => {
	const copy = new URL(fixtureUrl);
	copy.pathname = `/${name}`;
	return copy.toString();
})();
/** Ends at the hash the first data-only migration below was written for. */
const predecessor = "20270101T1959_bank_sync_record_lookups";
const invariants = ["sharing.importAccess.v1", "cashback.legacyCardRules.v1"];
const admin = async (statement: string) => {
	const client = new Client({ connectionString: fixtureUrl });
	await client.connect();
	try {
		await client.query(statement);
	} finally {
		await client.end();
	}
};
const run = async (...args: string[]) => {
	const child = Bun.spawn(["bun", ...args], {
		cwd: root,
		env: { ...process.env, DATABASE_URL: url, DO_NOT_TRACK: "1", PRISMA_TELEMETRY_DISABLED: "1" },
		stderr: "pipe",
		stdout: "pipe",
	});
	const [stdout, stderr, code] = await Promise.all([
		new Response(child.stdout).text(),
		new Response(child.stderr).text(),
		child.exited,
	]);
	if (code !== 0) throw new Error(`${args.join(" ")} failed: ${stdout}${stderr}`);
};

afterAll(() => admin(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`));

test("data-only migrations run on a database that crosses their hash on the way to the head", async () => {
	await admin(`CREATE DATABASE "${name}"`);
	const cli = join(
		dirname(createRequire(import.meta.url).resolve("prisma/package.json")),
		"dist/prisma.js",
	);
	const migrate = join(root, "scripts/migrate.ts");
	const client = new Client({ connectionString: url });
	await client.connect();
	const recorded = async () =>
		(
			await client.query<{ invariants: string[] }>(
				"SELECT invariants FROM prisma.signatures WHERE space='app'",
			)
		).rows[0]!.invariants.filter(invariant => invariants.includes(invariant));
	try {
		await run(cli, "db", "migrate", "--to", predecessor, "--no-advance-ref", "--db", url);
		expect(await recorded()).toEqual([]);
		await run(migrate);
		expect((await recorded()).toSorted()).toEqual(invariants.toSorted());
		const fn = await client.query<{ ok: boolean }>(
			"SELECT pg_get_functiondef(to_regprocedure('public.zaimu_shared_access(text,text,jsonb)')) LIKE '%creditCardImportId%' AS ok",
		);
		expect(fn.rows[0]!.ok).toBe(true);
		await run(migrate);
	} finally {
		await client.end();
	}
}, 240000);
