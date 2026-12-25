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

/** Current HH:mm on the owner's clock: the default time of a payment registered without one. */
export async function userFinancialTime(userId: string, now = businessNow()) {
	const user = await userCalendarPreference(userId);
	return financialTimeKey(now, resolveTimeZone(user?.preferredTimeZone, user?.preferredCountry));
}
