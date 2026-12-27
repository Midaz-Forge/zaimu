/**
 * In-process API over a seeded disposable database, shared by the route performance tests. Query counts
 * come from the API's own metrics headers, so they are the ones a real request would produce.
 */
import { resolve } from "node:path";
import { RedisClient } from "bun";
import { requireFixtureUrl } from "../../../scripts/testing/fixture";

export const FIXTURE_SIZE = 10000;
/** Median budgets from plan 0018: cold/CRUD under 1 s, warm cache under 100 ms. */
export const COLD_BUDGET_MS = 1000;
export const HOT_BUDGET_MS = 100;

/**
 * Queries a route may run above its recorded count. Cache fills and timing-dependent batching move the
 * count by one or two between identical runs; per-item (N+1) growth over the fixture is far larger.
 */
export const READ_QUERY_SLACK = 1;
export const WRITE_QUERY_SLACK = 2;

/** `PERFORMANCE_RECORD=1` rewrites the recorded baselines instead of asserting them. */
export const recording = process.env.PERFORMANCE_RECORD === "1";

export const median = (values: number[]) =>
	values.toSorted((a, b) => a - b)[Math.ceil(values.length / 2) - 1]!;

export async function loadBaseline<T>(name: string): Promise<T> {
	return (await Bun.file(resolve(import.meta.dir, name)).json()) as T;
}

export async function saveBaseline(name: string, value: Record<string, unknown>) {
	const sorted = Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b)));
	await Bun.write(resolve(import.meta.dir, name), `${JSON.stringify(sorted, null, "\t")}\n`);
}

export async function startPerformanceApi() {
	const databaseUrl = requireFixtureUrl("PERFORMANCE_DATABASE_URL");
	const redisUrl = requireFixtureUrl("CACHE_TEST_REDIS_URL");
	const reservation = Bun.serve({ fetch: () => new Response(), hostname: "127.0.0.1", port: 0 });
	const port = reservation.port!;
	await reservation.stop(true);
	// The shared harness modules read the port when imported, so it is set before any of them load.
	process.env.PERFORMANCE_API_PORT = String(port);
	const { installPerformanceClock, PERFORMANCE_REFERENCE_DATE } = await import("../../performance/clock");
	const { createPerformanceFetch } = await import("../../performance/local-fetch");
	installPerformanceClock();
	globalThis.fetch = createPerformanceFetch(globalThis.fetch);
	const origin = `http://127.0.0.1:${port}`;
	Object.assign(process.env, {
		BETTER_AUTH_URL: origin,
		DATABASE_QUERY_TIMEOUT_MS: "180000",
		DATABASE_STATEMENT_TIMEOUT_MS: "180000",
		DATABASE_URL: `${databaseUrl}?options=${encodeURIComponent(`-c zaimu.business_date=${PERFORMANCE_REFERENCE_DATE}`)}`,
		PERFORMANCE_FIXTURE_DATABASE_URL: databaseUrl,
		PERFORMANCE_METRICS_HEADERS: "true",
		REDIS_URL: redisUrl,
		TRUSTED_PROXIES: "127.0.0.1",
	});
	const { closeDatabase } = await import("sql");
	const { FIXTURE_PASSWORD, seedFixture } = await import("../../performance/seed-fixture");
	await seedFixture({ size: FIXTURE_SIZE, users: 1 });
	const { server } = await import("~/server");
	const { authSecondaryStorage } = await import("~/modules/auth/secondary-storage");
	const { distributedCache } = await import("~/shared/infra/cache/runtime");
	await Promise.all([authSecondaryStorage.connect(), distributedCache.connect()]);
	server.listen({ hostname: "127.0.0.1", port });
	// Same boot step as `main.ts`: without it the first comparisons pay the worker start.
	const { startComparisonStandby } = await import("~/modules/dashboard/infra/workers/comparison-standby");
	await startComparisonStandby();
	// Per-request logs would bury the test report.
	console.info = () => undefined;

	const base = new URL(origin);
	const response = await fetch(new URL("/api/auth/sign-in/email", base), {
		body: JSON.stringify({ email: "performance0@zaimu.local", password: FIXTURE_PASSWORD }),
		headers: {
			"content-type": "application/json",
			origin: "http://127.0.0.1:5173",
			"x-forwarded-for": "127.0.2.1",
		},
		method: "POST",
	});
	if (!response.ok) throw new Error(`Fixture login failed: HTTP ${response.status}`);
	const cookie = response.headers
		.getSetCookie()
		.map(value => value.split(";")[0])
		.join("; ");

	const redis = new RedisClient(redisUrl);
	const clearDataCache = async () => {
		let cursor = "0";
		do {
			const [next, keys] = (await redis.send("SCAN", [
				cursor,
				"MATCH",
				`${process.env.SERVICE_NAMESPACE}:v2:*`,
				"COUNT",
				"1000",
			])) as [string, string[]];
			if (keys.length) await redis.send("UNLINK", keys);
			cursor = next;
		} while (cursor !== "0");
	};
	const { inventoryRoutes } = await import("../../performance/inventory-schema");
	// The router itself is the source of truth: the OpenAPI document is only built by the export script.
	const paths: Record<string, Record<string, unknown>> = {};
	for (const { method, path } of server.routes) {
		if (path.startsWith("/docs") || path.includes("*")) continue;
		paths[path] = { ...paths[path], [method.toLowerCase()]: {} };
	}
	return {
		base,
		clearDataCache,
		cookie,
		/** Every route the running API mounts. */
		routes: inventoryRoutes({ paths }),
		stop: async () => {
			redis.close();
			await server.stop(true);
			await closeDatabase();
		},
	};
}
