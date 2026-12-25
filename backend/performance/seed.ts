import { PERFORMANCE_DATABASE, PERFORMANCE_POSTGRES_PORT } from "./endpoints";
const performanceDatabaseUrl = process.env.PERFORMANCE_DATABASE_URL;

if (!performanceDatabaseUrl) throw new Error("Defina PERFORMANCE_DATABASE_URL");

const databaseUrl = new URL(performanceDatabaseUrl);
const databaseName = databaseUrl.pathname.slice(1);
if (
	databaseUrl.protocol !== "postgresql:" ||
	databaseUrl.hostname !== "127.0.0.1" ||
	databaseUrl.port !== String(PERFORMANCE_POSTGRES_PORT) ||
	databaseName !== PERFORMANCE_DATABASE ||
	databaseUrl.username !== "performance" ||
	databaseUrl.search ||
	databaseUrl.hash
)
	throw new Error(
		`Dedicated PostgreSQL 127.0.0.1:${PERFORMANCE_POSTGRES_PORT}/${PERFORMANCE_DATABASE} required`,
	);
const size = Number(process.env.PERFORMANCE_FIXTURE_SIZE ?? 100000);
if (![10, 10000, 100000].includes(size)) throw new Error("PERFORMANCE_FIXTURE_SIZE: 10, 10000 ou 100000");
const users = Number(process.env.PERFORMANCE_FIXTURE_USERS ?? 1);
if (!Number.isInteger(users) || users < 1 || users > 20) throw new Error("PERFORMANCE_FIXTURE_USERS: 1 a 20");

process.env.DATABASE_URL = performanceDatabaseUrl;
// Bulk fixture writes are larger than API requests; keep a finite, seed-only budget.
process.env.DATABASE_QUERY_TIMEOUT_MS ??= "180000";
process.env.DATABASE_STATEMENT_TIMEOUT_MS ??= "180000";

const migration = Bun.spawnSync(["bun", "scripts/migrate.ts"], {
	cwd: new URL("../../packages/sql", import.meta.url).pathname,
	env: process.env,
	stderr: "inherit",
	stdout: "inherit",
});
if (migration.exitCode !== 0) process.exit(migration.exitCode);

const { closeDatabase } = await import("sql");
const { seedFixture } = await import("./seed-fixture");
try {
	console.log(JSON.stringify(await seedFixture({ size, users })));
} finally {
	await closeDatabase();
}
