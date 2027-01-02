import { afterAll, expect, test } from "bun:test";
import { cp, mkdtemp, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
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
const migration = "20270102T0242_shared_import_access";
const admin = async (statement: string) => {
	const client = new Client({ connectionString: fixtureUrl });
	await client.connect();
	try {
		await client.query(statement);
	} finally {
		await client.end();
	}
};

afterAll(() => admin(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`));

test("a data-only migration at the head contract runs through its invariant", async () => {
	await admin(`CREATE DATABASE "${name}"`);
	const copy = await mkdtemp(join(tmpdir(), "zaimu-data-invariant-"));
	try {
		for (const entry of ["scripts", "src", "out", "prisma.config.ts"])
			await cp(join(root, entry), join(copy, entry), { recursive: true });
		await cp(join(root, "migrations/snapshots"), join(copy, "migrations/snapshots"), {
			recursive: true,
		});
		// A database migrated before the data-only migration existed is at the same head hash without its invariant.
		const before = join(copy, "migrations/app");
		await cp(join(root, "migrations/app"), before, {
			filter: source => !source.endsWith(migration),
			recursive: true,
		});
		await symlink(join(root, "node_modules"), join(copy, "node_modules"), "dir");
		const run = async () => {
			const child = Bun.spawn(["bun", join(copy, "scripts/migrate.ts")], {
				cwd: copy,
				env: { ...process.env, DATABASE_URL: url, DO_NOT_TRACK: "1", PRISMA_TELEMETRY_DISABLED: "1" },
				stderr: "pipe",
				stdout: "pipe",
			});
			const [stdout, stderr, code] = await Promise.all([
				new Response(child.stdout).text(),
				new Response(child.stderr).text(),
				child.exited,
			]);
			if (code !== 0) throw new Error(`migrate failed: ${stdout}${stderr}`);
			return stdout + stderr;
		};
		const client = new Client({ connectionString: url });
		await client.connect();
		try {
			await run();
			const missing = await client.query<{ ok: boolean }>(
				"SELECT invariants @> ARRAY[$1]::text[] AS ok FROM prisma.signatures WHERE space='app'",
				["sharing.importAccess.v1"],
			);
			expect(missing.rows[0].ok).toBe(false);
			await cp(join(root, "migrations/app", migration), join(before, migration), {
				recursive: true,
			});
			await run();
			const applied = await client.query<{ ok: boolean }>(
				"SELECT invariants @> ARRAY[$1]::text[] AS ok FROM prisma.signatures WHERE space='app'",
				["sharing.importAccess.v1"],
			);
			expect(applied.rows[0].ok).toBe(true);
			const fn = await client.query<{ ok: boolean }>(
				"SELECT pg_get_functiondef(to_regprocedure('public.zaimu_shared_access(text,text,jsonb)')) LIKE '%creditCardImportId%' AS ok",
			);
			expect(fn.rows[0].ok).toBe(true);
			await run();
		} finally {
			await client.end();
		}
	} finally {
		await rm(copy, { force: true, recursive: true });
	}
}, 240000);
