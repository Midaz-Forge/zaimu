import { expect, test } from "bun:test";
import type { ClientBase } from "pg";
import { serializeQueries } from "./serialize-queries";

function fakeClient() {
	const state = { active: 0, peak: 0, started: [] as string[] };
	const client = {
		async query(text: string) {
			state.started.push(text);
			state.peak = Math.max(state.peak, ++state.active);
			await Bun.sleep(1);
			state.active--;
			if (text === "fail") throw new Error("failed");
			return text;
		},
	};
	serializeQueries(client as unknown as Pick<ClientBase, "query">);
	return { client, state };
}

test("concurrent queries of a connection run one at a time, in order", async () => {
	const { client, state } = fakeClient();
	expect(await Promise.all(["a", "b", "c"].map(text => client.query(text)))).toEqual(["a", "b", "c"]);
	expect(state).toMatchObject({ peak: 1, started: ["a", "b", "c"] });
});

test("a failed query rejects only its own caller and does not block the next ones", async () => {
	const { client, state } = fakeClient();
	const results = await Promise.allSettled(["a", "fail", "b"].map(text => client.query(text)));
	expect(results.map(result => result.status)).toEqual(["fulfilled", "rejected", "fulfilled"]);
	expect(state.peak).toBe(1);
	expect(await client.query("later")).toBe("later");
});

test("callback queries and cursors reach pg directly", () => {
	const calls: unknown[][] = [];
	const client = { query: (...args: unknown[]) => void calls.push(args) };
	serializeQueries(client as unknown as Pick<ClientBase, "query">);
	const callback = () => undefined;
	const cursor = { submit: () => undefined };
	client.query("select 1", callback);
	client.query(cursor);
	expect(calls).toEqual([["select 1", callback], [cursor]]);
});
