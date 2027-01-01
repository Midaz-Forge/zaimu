import type { NormalizedRecord } from "./normalize";

/**
 * A card line the bank has not billed gets its statement from the card's own rules. Editing those rules moves the
 * forecast without the bank saying anything, so both readings are compared without it: only a bill the bank reports
 * can correct the calendar of an entry.
 */
export function comparableReadings(
	previous: NormalizedRecord,
	next: NormalizedRecord,
): [NormalizedRecord, NormalizedRecord] {
	if (next.billId) return [previous, next];
	const withoutForecast = (record: NormalizedRecord): NormalizedRecord => ({
		...record,
		dueDate: null,
		incomplete: record.incomplete.filter(item => item !== "calendar"),
		statementDate: null,
	});
	return [withoutForecast(previous), withoutForecast(next)];
}
