import { afterAll, beforeAll, expect, test } from "bun:test";
import { QueryClient } from "@tanstack/react-query";

if (!globalThis.window)
	Object.defineProperty(globalThis, "window", {
		configurable: true,
		value: { location: { origin: "http://localhost" } },
	});

/** Stands in for the realtime stream: the test emits the events the server would send. */
class FakeEventSource {
	static current: FakeEventSource | undefined;
	private readonly listeners = new Map<string, ((event: { data: string }) => void)[]>();
	constructor() {
		FakeEventSource.current = this;
	}
	addEventListener(type: string, listener: (event: { data: string }) => void) {
		this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener]);
	}
	close() {}
	emit(type: string, data: unknown = {}) {
		for (const listener of this.listeners.get(type) ?? []) listener({ data: JSON.stringify(data) });
	}
}
Object.defineProperty(globalThis, "EventSource", { configurable: true, value: FakeEventSource });

const { connectRealtimeInvalidation } = await import("../realtime");
const { waitForImportBatch } = await import("./import-job-progress");

type Status = "QUEUED" | "RUNNING" | "SUCCEEDED" | "FAILED";
const entry = (index: number, status: Status, importId: string | null = null) => ({
	error: status === "FAILED" ? "Não foi possível processar o arquivo" : null,
	fileName: `${index}.pdf`,
	ignoredCount: 0,
	importId,
	index,
	status,
	success: status === "SUCCEEDED",
});
type Entry = ReturnType<typeof entry>;
const batchOf = (results: Entry[]) => ({
	batchId: "batch",
	results,
	status: results.every(item => item.status === "SUCCEEDED" || item.status === "FAILED")
		? ("COMPLETED" as const)
		: ("RUNNING" as const),
});
const push = (file: Entry | undefined, summary: unknown = null) =>
	FakeEventSource.current!.emit("domain", {
		aggregateId: "batch",
		aggregateType: "importBatch",
		eventType: "progress",
		payload: file ? { file, summary } : undefined,
	});
const settle = () => new Promise(resolve => setTimeout(resolve, 0));

let disconnect: () => void;
beforeAll(() => {
	disconnect = connectRealtimeInvalidation(new QueryClient(), "user:test", () => "user:test");
});
afterAll(() => disconnect());

/** Follows a batch whose server copy is `server`, recording what the handlers saw. */
function follow(server: () => Entry[]) {
	const seen = { imported: [] as unknown[], progress: [] as number[], reads: 0, unconfirmed: 0 };
	const done = waitForImportBatch(
		"batch",
		async () => {
			seen.reads++;
			return batchOf(server());
		},
		{
			onImported: summary => seen.imported.push(summary),
			onProgress: ({ completed }) => seen.progress.push(completed),
			onUnconfirmed: () => seen.unconfirmed++,
		},
	);
	return { done, seen };
}

test("pushed files are applied as they land, without re-reading the batch", async () => {
	const { done, seen } = follow(() => [entry(0, "QUEUED"), entry(1, "QUEUED"), entry(2, "QUEUED")]);
	await settle();
	push(entry(0, "SUCCEEDED", "a"), { id: "account:x", pendingItemCount: 2 });
	await settle();
	push(entry(1, "FAILED"));
	await settle();
	push(entry(2, "SUCCEEDED", "b"), { id: "account:x", pendingItemCount: 5 });
	const batch = await done;
	expect(seen.reads).toBe(1);
	expect(seen.progress).toEqual([0, 1, 2, 3]);
	expect(seen.imported).toEqual([
		{ id: "account:x", pendingItemCount: 2 },
		{ id: "account:x", pendingItemCount: 5 },
	]);
	expect(seen.unconfirmed).toBe(0);
	expect(batch).toEqual(
		batchOf([entry(0, "SUCCEEDED", "a"), entry(1, "FAILED"), entry(2, "SUCCEEDED", "b")]),
	);
});

test("a reconnect re-reads the batch, and files that finished unseen ask for a re-read of the list", async () => {
	let server = [entry(0, "QUEUED"), entry(1, "QUEUED")];
	const { done, seen } = follow(() => server);
	await settle();
	push(entry(0, "SUCCEEDED", "a"), { id: "account:x", pendingItemCount: 1 });
	await settle();
	// The push for file 1 was lost while the stream was down.
	server = [entry(0, "SUCCEEDED", "a"), entry(1, "SUCCEEDED", "b")];
	FakeEventSource.current!.emit("ready");
	const batch = await done;
	expect(seen.reads).toBe(2);
	expect(seen.imported).toEqual([{ id: "account:x", pendingItemCount: 1 }]);
	expect(seen.unconfirmed).toBe(1);
	expect(batch.status).toBe("COMPLETED");
	expect(batch.results.map(item => item.importId)).toEqual(["a", "b"]);
});

test("a push without data, or one the batch does not list, re-reads the batch", async () => {
	let server = [entry(0, "QUEUED")];
	const { done, seen } = follow(() => server);
	await settle();
	push(undefined);
	await settle();
	expect(seen.reads).toBe(2);
	push(entry(3, "SUCCEEDED", "z"));
	await settle();
	expect(seen.reads).toBe(3);
	server = [entry(0, "FAILED")];
	push(undefined);
	await done;
	expect(seen.reads).toBe(4);
	expect(seen.unconfirmed).toBe(1);
});

test("a pushed file a fresh read still does not list is dropped instead of re-read forever", async () => {
	let server = [entry(0, "QUEUED")];
	const { done, seen } = follow(() => server);
	await settle();
	push(entry(7, "SUCCEEDED", "foreign"), { id: "account:y", pendingItemCount: 1 });
	await settle();
	await settle();
	// One re-read confirms the file is not in the batch; no further reads follow.
	expect(seen.reads).toBe(2);
	await settle();
	expect(seen.reads).toBe(2);
	expect(seen.progress.at(-1)).toBe(0);
	server = [entry(0, "SUCCEEDED", "a")];
	push(entry(0, "SUCCEEDED", "a"), { id: "account:x", pendingItemCount: 2 });
	const batch = await done;
	expect(seen.reads).toBe(2);
	expect(batch.results).toEqual([entry(0, "SUCCEEDED", "a")]);
	// Its summary may already be in the list, so the list is re-read once at the end.
	expect(seen.unconfirmed).toBe(1);
});

test("an older file's summary pushed late does not replace a newer one", async () => {
	const { done, seen } = follow(() => [entry(0, "QUEUED"), entry(1, "QUEUED")]);
	await settle();
	push(entry(1, "SUCCEEDED", "b"), { id: "account:x", pendingItemCount: 5 });
	await settle();
	push(entry(0, "SUCCEEDED", "a"), { id: "account:x", pendingItemCount: 2 });
	await done;
	expect(seen.imported).toEqual([{ id: "account:x", pendingItemCount: 5 }]);
	expect(seen.unconfirmed).toBe(1);
	expect(seen.reads).toBe(1);
});

test("a failed read ends the wait and asks for a re-read of the list", async () => {
	let confirmed = true;
	await expect(
		waitForImportBatch(
			"batch",
			async () => {
				throw new Error("offline");
			},
			{ onUnconfirmed: () => (confirmed = false) },
		),
	).rejects.toThrow("offline");
	expect(confirmed).toBe(false);
});
