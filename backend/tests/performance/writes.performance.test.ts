/**
 * One performance test per write scenario: every measured action succeeds, stays within its latency
 * budget and does not run more SQL queries than the recorded baseline. Scenarios clean up after
 * themselves. See backend/performance/README.md ("Testes de performance por rota").
 */
import { afterAll, describe, expect, test } from "bun:test";
import {
	COLD_BUDGET_MS,
	loadBaseline,
	median,
	recording,
	saveBaseline,
	startPerformanceApi,
	WRITE_QUERY_SLACK,
} from "./harness";

const ITERATIONS = 3;
/** Parsing a whole statement and a full snapshot are not CRUD. */
const actionBudgetMs: Record<string, number> = { parse: 15000, snapshot: 30000 };

/** Actions that do not meet their budget yet; the ceiling still catches them getting worse. */
const knownSlowMs: Record<string, number> = {
	// Approving 1000 imported purchases takes about 4 s, mostly bulk inserts (target: 1 s).
	"invoiceImportApproval:approve": 10000,
};

const api = await startPerformanceApi();
const { mutationScenarios, runMutationScenario } = await import("../../performance/mutations");
const { writeProbes } = await import("../../performance/write-probes");
const { runWriteProbe } = await import("../../performance/write-sweep-core");
const { dispose, routeKey } = await import("../../performance/write-plan");

const uncovered = Object.fromEntries(
	api.routes
		.filter(route => route.method !== "GET")
		.flatMap(route => {
			const disposition = dispose(route);
			return disposition.kind === "pending" ? [[routeKey(route), disposition.reason]] : [];
		}),
);
const budgets = await loadBaseline<Record<string, number>>("write-budgets.json");
const recorded: Record<string, number> = {};
const context = { base: api.base, cookies: [api.cookie], iterations: ITERATIONS, load: 1 };
const scenarios = [
	...writeProbes.map(probe => [probe.name, () => runWriteProbe(probe, context)] as const),
	...mutationScenarios.map(name => [name, () => runMutationScenario(name, context)] as const),
];

afterAll(async () => {
	if (recording) {
		await saveBaseline("write-budgets.json", recorded);
		await saveBaseline("uncovered-writes.json", uncovered);
	}
	await api.stop();
});

// A new write route fails here until it gets a scenario or is listed, with its reason, as uncovered.
test("every write route has a scenario or is listed as uncovered", async () => {
	if (!recording) expect(uncovered).toEqual(await loadBaseline("uncovered-writes.json"));
});

describe("write scenarios", () => {
	test.each(scenarios)(
		"%s",
		async (name, run) => {
			const result = await run();
			expect(result.errors).toEqual([]);
			expect(Object.keys(result.actions)).toEqual(expect.arrayContaining(result.expectedActions));
			for (const action of Object.keys(result.actions)) {
				const samples = result.samples.filter(sample => sample.action === action);
				expect(samples.every(sample => sample.businessQueries !== null)).toBeTrue();
				// The lowest count of the repetitions: a one-off lookup (a cache being filled) would make the
				// test flaky. Grouped by input size so per-item growth still shows in the larger one.
				const queries = Math.max(
					...[...Map.groupBy(samples, sample => ("size" in sample ? sample.size : 1)).values()].map(
						group => Math.min(...group.map(sample => sample.businessQueries!)),
					),
				);
				const key = `${name}:${action}`;
				if (recording) recorded[key] = queries;
				else {
					expect(budgets[key], `${key} has no recorded query budget`).toBeDefined();
					expect(queries, key).toBeLessThanOrEqual(budgets[key]! + WRITE_QUERY_SLACK);
				}
				expect(median(samples.map(sample => sample.durationMs)), key).toBeLessThan(
					knownSlowMs[key] ?? actionBudgetMs[action] ?? COLD_BUDGET_MS,
				);
			}
			// Importing 1000 purchases three times outlasts the runner's default per-test timeout.
		},
		240000,
	);
});
