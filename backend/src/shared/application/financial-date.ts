import { businessNow, financialDateKey, financialTimeKey, resolveTimeZone } from "@zaimu/finance/time-zone";
import { queryRaw } from "~/shared/infra/sql";

export function financialDate(now = businessNow(), country?: string | null, preference?: string | null) {
	return financialDateKey(now, resolveTimeZone(preference, country));
}

async function userCalendarPreference(userId: string) {
	const [user] = await queryRaw<{ preferredCountry: string | null; preferredTimeZone: string | null }>(
		'SELECT "preferredCountry","preferredTimeZone" FROM "user" WHERE "id"=$1',
		[userId],
	);
	return user;
}

export async function userFinancialDate(userId: string, now = businessNow()) {
	const user = await userCalendarPreference(userId);
	return financialDate(now, user?.preferredCountry, user?.preferredTimeZone);
}

/**
 * Start of the user's civil day as the calendar Date the dashboard calculations use. Never derive it from the
 * server day: near midnight that is already the next day (or month), which the materialization, bound to the
 * user's zone, has not reached, so occurrences in between would be neither booked nor forecast.
 */
export async function userFinancialDay(userId: string, now = businessNow()) {
	return new Date(`${await userFinancialDate(userId, now)}T00:00:00`);
}

/** Current HH:mm on the owner's clock: the default time of a payment registered without one. */
export async function userFinancialTime(userId: string, now = businessNow()) {
	const user = await userCalendarPreference(userId);
	return financialTimeKey(now, resolveTimeZone(user?.preferredTimeZone, user?.preferredCountry));
}
