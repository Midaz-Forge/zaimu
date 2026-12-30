import type { ClientBase } from "pg";

/**
 * Runs the queries of one connection one at a time. Code sharing a transaction may start several at
 * once; pg deprecated its internal queue for that and removes it in 9.0. Order and results are the same.
 */
export function serializeQueries(client: Pick<ClientBase, "query">) {
	const query = client.query;
	let last: Promise<void> | undefined;
	client.query = ((...args: unknown[]) => {
		const [config] = args;
		const isSubmittable =
			typeof config === "object" &&
			config !== null &&
			"submit" in config &&
			typeof config.submit === "function";
		// Callbacks (pool.query, on a connection of its own) and cursors return no promise to wait for.
		if (isSubmittable || typeof args.at(-1) === "function") return Reflect.apply(query, client, args);
		const run = () => Reflect.apply(query, client, args) as Promise<unknown>;
		const result = last ? last.then(run) : run();
		const settle = () => {
			if (last === settled) last = undefined;
		};
		const settled: Promise<void> = result.then(settle, settle);
		last = settled;
		return result;
	}) as typeof client.query;
}
