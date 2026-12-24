import { queryRaw } from "~/shared/infra/sql";
import type { NormalizedRecord } from "../domain/normalize";
import { billedNativeMoney } from "./native-review-money";

export interface ReviewRecord extends Record<string, unknown> {
	localId: string | null;
	reviewItemId: string;
	snapshot: NormalizedRecord;
}

/** The bank records waiting on these review items; items without one did not come from bank sync. */
export async function reviewRecords(itemIds: readonly string[]) {
	const rows = itemIds.length
		? await queryRaw<ReviewRecord>(
				`SELECT "reviewItemId", "localId", "snapshot" FROM "BankSyncRecord" WHERE "reviewItemId"=ANY($1::text[]) AND "state"='REVIEW' ORDER BY "id"`,
				[[...itemIds]],
			)
		: [];
	return new Map(rows.map(row => [row.reviewItemId, row]));
}

/** Billed in another currency and without the bank's own charge in the destination's one. */
export const isForeignRecord = (record: ReviewRecord, nativeCurrency: string) =>
	(billedNativeMoney(record.snapshot, nativeCurrency) ?? record.snapshot).currency !== nativeCurrency;
