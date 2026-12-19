import { onImportBatchProgress } from "../realtime";

// Safety net only: progress normally arrives over the realtime stream.
const fallbackPollMs = 20_000;

export interface ImportProgress {
	completed: number;
	total: number;
}

// Retain accepted jobs after a polling/network failure. Retrying resumes status,
// never submits already accepted PDFs a second time.
const acceptedBatches = new Map<string, string>();

export async function resumeImportBatch<T>(
	key: string,
	enqueue: () => Promise<{ batchId: string }>,
	wait: (batchId: string) => Promise<T>,
): Promise<T> {
	const storageKey = `import-batch:${key}`;
	let stored: string | undefined;
	try {
		stored = sessionStorage.getItem(storageKey) ?? undefined;
	} catch {}
	let batchId = acceptedBatches.get(key) ?? stored;
	if (!batchId) {
		batchId = (await enqueue()).batchId;
		acceptedBatches.set(key, batchId);
		try {
			sessionStorage.setItem(storageKey, batchId);
		} catch {}
	}
	const result = await wait(batchId);
	acceptedBatches.delete(key);
	try {
		sessionStorage.removeItem(storageKey);
	} catch {}
	return result;
}

type FileStatus = "QUEUED" | "RUNNING" | "SUCCEEDED" | "FAILED";
const isFinished = (status: FileStatus) => status === "SUCCEEDED" || status === "FAILED";

export interface ImportBatchHandlers<Summary> {
	onProgress?: (progress: ImportProgress) => void;
	/** A file's pending import, as soon as the worker pushed it. */
	onImported?: (summary: Summary) => void;
	/** Some file's outcome was not pushed (or not in order): what `onImported` showed needs a re-read. */
	onUnconfirmed?: () => void;
}

/** What the worker pushes for each file it finishes: its batch entry and the pending import it now belongs to. */
const pushedFile = <Result>(payload: unknown) => {
	const pushed = payload as
		{ file?: Result & { index?: unknown; status?: unknown }; summary?: unknown } | undefined;
	const file = pushed?.file;
	return file && typeof file.index === "number" && isFinished(file.status as FileStatus)
		? { file: file as Result & { index: number; status: FileStatus }, summary: pushed.summary ?? null }
		: undefined;
};

/**
 * Follows an accepted batch to its end. The batch is read once; after that each file's outcome is taken
 * from the worker's push and kept here, without re-reading. The batch is read again only after a stream
 * reconnect (pushes may have been lost), on the slow fallback poll, or when a push does not fit the batch.
 */
export async function waitForImportBatch<
	T extends {
		status: "QUEUED" | "RUNNING" | "COMPLETED";
		results: { index: number; status: FileStatus }[];
	},
	Summary = unknown,
>(batchId: string, read: () => Promise<T>, handlers: ImportBatchHandlers<Summary> = {}): Promise<T> {
	type Result = T["results"][number];
	const pushed = new Map<number, Result>();
	let latestSummaryIndex = -1;
	let unconfirmed = false;
	let wake: (() => void) | undefined;
	// A push that lands while a read is in flight must be looked at again, not lost.
	let dirty = false;
	let needsRead = true;
	const unsubscribe = onImportBatchProgress(batchId, payload => {
		const progress = pushedFile<Result>(payload);
		if (!progress) needsRead = true;
		else if (!pushed.has(progress.file.index)) {
			pushed.set(progress.file.index, progress.file);
			if (progress.summary) {
				// Files land in order; an older file's summary must not replace a newer one.
				if (progress.file.index < latestSummaryIndex) unconfirmed = true;
				else {
					latestSummaryIndex = progress.file.index;
					handlers.onImported?.(progress.summary as Summary);
				}
			}
		}
		dirty = true;
		wake?.();
	});
	let batch: T | undefined;
	let finished = false;
	try {
		for (;;) {
			dirty = false;
			const fresh = needsRead;
			if (needsRead) {
				needsRead = false;
				batch = await read();
			}
			const current: T = batch!;
			const known = new Set(current.results.map(item => item.index));
			const unknown = [...pushed.keys()].filter(index => !known.has(index));
			if (unknown.length) {
				// A pushed file the batch does not list means the copy here is out of date.
				if (!fresh) {
					needsRead = true;
					continue;
				}
				// The server's own copy does not list it either: it is not part of this batch. Drop it rather
				// than re-reading forever, and re-read the pending list in case its summary was applied.
				for (const index of unknown) pushed.delete(index);
				unconfirmed = true;
			}
			const results = current.results.map(item => pushed.get(item.index) ?? item);
			const completed = results.filter(item => isFinished(item.status)).length;
			handlers.onProgress?.({ completed, total: results.length });
			if (completed === results.length) {
				finished = true;
				// Files that finished without a push here put pending imports this client never saw.
				if (results.some(item => !pushed.has(item.index))) unconfirmed = true;
				return { ...current, results, status: "COMPLETED" };
			}
			if (dirty || needsRead) continue;
			await new Promise<void>(resolve => {
				const timer = setTimeout(() => {
					needsRead = true;
					resolve();
				}, fallbackPollMs);
				wake = () => {
					clearTimeout(timer);
					resolve();
				};
			});
			wake = undefined;
		}
	} finally {
		unsubscribe();
		// A batch left unfinished (failed read) may also have put pending imports this client never saw.
		if (unconfirmed || !finished) handlers.onUnconfirmed?.();
	}
}
