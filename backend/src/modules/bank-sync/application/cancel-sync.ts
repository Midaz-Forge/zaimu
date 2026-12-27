import { queryRaw, withRawTransaction } from "~/shared/infra/sql";
import { lockConfiguration } from "./configuration";
import { RunEvents } from "./run-events";

/**
 * Cancels the user's queued or running search; webhook runs go on. The worker notices at its next lease check and
 * writes nothing else. What it already imported stays, and the checkpoint of an account it had not finished does
 * not move, so the next search covers it again. Returns whether there was a search to cancel.
 */
export async function cancelSync(userId: string) {
	const canceled = await withRawTransaction(async () => {
		// Same lock order as the worker's record writes: configuration, then run.
		await lockConfiguration(userId);
		return queryRaw<{ id: string }>(
			`UPDATE "BankSyncRun" SET "status"='CANCELED', "finishedAt"=now(), "lockedUntil"=NULL WHERE "userId"=$1 AND "scope" IS NULL AND "status" IN ('QUEUED','RUNNING') RETURNING "id"`,
			[userId],
		);
	});
	// The worker still pushes the finish with what the run changed; this only shows the new status right away.
	await Promise.all(canceled.map(run => new RunEvents(userId, run.id, false).progress(true)));
	return { success: canceled.length > 0 };
}
