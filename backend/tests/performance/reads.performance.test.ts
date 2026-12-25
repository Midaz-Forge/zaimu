/**
 * One performance test per read route: SQL query count (cold and cached) may not grow past the recorded
 * baseline and median latency stays within budget. See backend/performance/README.md ("Testes de performance por rota").
 */
import { afterAll, describe, expect, test } from "bun:test";
import {
	COLD_BUDGET_MS,
	HOT_BUDGET_MS,
	loadBaseline,
	median,
	READ_QUERY_SLACK,
	recording,
	saveBaseline,
	startPerformanceApi,
} from "./harness";

const SAMPLES = 5;
/**
 * Routes that do not meet the cold budget yet (CPU-bound over the 10k fixture, about 0.7 to 1.3 s when
 * recorded). The higher ceiling still catches them getting worse; delete the entry once optimized.
 */
const knownSlowColdMs: Record<string, number> = {
	"GET /dashboard/comparison": 2500,
	"GET /loans/planner/context": 2500,
};
interface Budget {
	cold: number;
	hot: number;
}

const api = await startPerformanceApi();
const { captureRequest } = await import("../../performance/runner");
const { classifyRoute, discoverFixture, resolvePath, routeParams } =
	await import("../../performance/sweep-core");

const call = (method: string, path: string, body?: unknown) =>
	captureRequest(new URL(path, api.base), {
		body: body === undefined ? undefined : JSON.stringify(body),
		headers: {
			cookie: api.cookie,
			...(method === "GET"
				? {}
				: { "content-type": "application/json", origin: "http://127.0.0.1:5173" }),
		},
		method,
	});
const fixture = await discoverFixture(async path => {
	const { sample, text } = await call("GET", path);
	return sample.status === 200 ? (JSON.parse(text) as unknown) : undefined;
});

const measured: { key: string; method: string; path: string; body?: unknown }[] = [];
const unmeasured: Record<string, string> = {};
for (const route of api.routes) {
	const key = `${route.method} ${route.path}`;
	const decision = classifyRoute(route);
	if (decision.action === "skip") {
		// Mutations belong to writes.performance.test.ts.
		if (route.method === "GET") unmeasured[key] = decision.reason;
		continue;
	}
	const { missing, path } = resolvePath(route.path, routeParams(route.path, fixture));
	if (path) measured.push({ body: decision.body, key, method: decision.method, path });
	else unmeasured[key] = `no fixture value for :${missing.join(", :")}`;
}

const budgets = await loadBaseline<Record<string, Budget>>("read-budgets.json");
const recorded: Record<string, Budget> = {};

afterAll(async () => {
	if (recording) {
		await saveBaseline("read-budgets.json", recorded);
		await saveBaseline("unmeasured-reads.json", unmeasured);
	}
	await api.stop();
});

test("every read route is measured or listed with the reason it is not", async () => {
	if (!recording) expect(unmeasured).toEqual(await loadBaseline("unmeasured-reads.json"));
});

describe("read routes", () => {
	test.each(measured.map(route => [route.key, route] as const))("%s", async (key, route) => {
		const sample = async (cold: boolean) => {
			if (cold) await api.clearDataCache();
			const { sample } = await call(route.method, route.path, route.body);
			expect(sample.error).toBeUndefined();
			expect(sample.status).toBe(200);
			expect(sample.businessQueries).not.toBeNull();
			return sample;
		};
		const cold = [];
		for (let index = 0; index < SAMPLES; index++) cold.push(await sample(true));
		await sample(false);
		const hot = [];
		for (let index = 0; index < SAMPLES; index++) hot.push(await sample(false));

		const queries = {
			cold: Math.max(...cold.map(item => item.businessQueries!)),
			hot: Math.max(...hot.map(item => item.businessQueries!)),
		};
		if (recording) recorded[key] = queries;
		else {
			expect(budgets[key], "route has no recorded query budget").toBeDefined();
			expect(queries.cold).toBeLessThanOrEqual(budgets[key]!.cold + READ_QUERY_SLACK);
			expect(queries.hot).toBeLessThanOrEqual(budgets[key]!.hot + READ_QUERY_SLACK);
		}
		expect(median(cold.map(item => item.durationMs))).toBeLessThan(
			knownSlowColdMs[key] ?? COLD_BUDGET_MS,
		);
		expect(median(hot.map(item => item.durationMs))).toBeLessThan(HOT_BUDGET_MS);
	});
});
