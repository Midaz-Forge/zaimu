import { join, resolve } from "node:path";
import { assertFixtureUrl } from "../../../scripts/testing/fixture";

const sqlRoot = resolve(import.meta.dir, "..");

/** Suites that need the production schema; the others create their own tables in an empty database. */
export function needsMigratedSchema(file: string) {
	return (
		file.endsWith("migrate-transition.e2e.test.ts") ||
		file.endsWith("prisma8-fresh-history.e2e.test.ts") ||
		file.endsWith("prisma8-native-successors.e2e.test.ts") ||
		file.endsWith("database.e2e.test.ts") ||
		file.endsWith("migrations.e2e.test.ts") ||
		file.endsWith("prisma8-runtime.integration.test.ts") ||
		file.endsWith("prisma8-contract-parity.integration.test.ts") ||
		file.endsWith("normalized-refunds.test.ts") ||
		file.endsWith("statement-reads.integration.test.ts") ||
		file.endsWith("associate-purchase-as-fee.integration.test.ts") ||
		file.endsWith("import-purchase-taxes.integration.test.ts") ||
		file.endsWith("discard-import-item.integration.test.ts") ||
		file.endsWith("parsed-batch-import.integration.test.ts") ||
		file.endsWith("review-item-responses.integration.test.ts") ||
		file.endsWith("src/tests/query-metrics.test.ts") ||
		file.endsWith("RabbitMqBroker.integration.test.ts") ||
		file.endsWith("bank-sync.integration.test.ts") ||
		file.endsWith("bank-loans.integration.test.ts") ||
		file.endsWith("missing-stores.integration.test.ts") ||
		file.endsWith("cashback-rewards.integration.test.ts") ||
		file.endsWith("materialization.test.ts") ||
		file.endsWith(".performance.test.ts")
	);
}

/** Run the production migrations inside the runner's disposable database. */
export async function migrateSchema(
	url: string,
	env: Record<string, string | undefined>,
	onChild?: (child: ReturnType<typeof Bun.spawn> | undefined) => void,
) {
	assertFixtureUrl(url, env);
	const child = Bun.spawn(["bun", join(sqlRoot, "scripts/migrate.ts")], {
		cwd: sqlRoot,
		env: { ...env, DATABASE_URL: url },
		stderr: "inherit",
		stdout: "inherit",
		timeout: 240000,
	});
	onChild?.(child);
	const code = await child.exited;
	onChild?.(undefined);
	if (code !== 0) throw new Error("Production migration failed on empty disposable database");
}
