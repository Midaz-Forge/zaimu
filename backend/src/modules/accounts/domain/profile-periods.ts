import { HttpException } from "~/shared/errors";

/** Effective date stored for a period that starts from the beginning of history. */
export const PROFILE_FROM_BEGINNING_DATE = "0001-01-01";

export interface ProfilePeriod {
	endDate?: null | string;
	profileId: string;
	/** Missing or null means the period starts from the beginning of history. */
	startDate?: null | string;
}

const dayAfter = (date: string) => {
	const day = new Date(`${date}T12:00:00Z`);
	day.setUTCDate(day.getUTCDate() + 1);
	return day.toISOString().slice(0, 10);
};

/** Sorted periods; rejects inverted and overlapping ones. */
export function orderedProfilePeriods<T extends ProfilePeriod>(periods: T[]): T[] {
	const sorted = periods.toSorted((a, b) =>
		(a.startDate ?? PROFILE_FROM_BEGINNING_DATE).localeCompare(
			b.startDate ?? PROFILE_FROM_BEGINNING_DATE,
		),
	);
	for (const [index, period] of sorted.entries()) {
		const next = sorted[index + 1];
		if (period.endDate && period.startDate && period.endDate < period.startDate)
			throw new HttpException("Fim do período anterior ao início", 400);
		if (next && (period.endDate ?? "9999-12-31") >= (next.startDate ?? PROFILE_FROM_BEGINNING_DATE))
			throw new HttpException("Períodos de perfil não podem se sobrepor", 400);
	}
	return sorted;
}

/** Dated changes equivalent to ordered periods: the default profile takes over wherever a period ends in a gap. */
export function profilePeriodChanges(periods: ProfilePeriod[], defaultProfileId: string | undefined) {
	return periods.flatMap((period, index) => {
		const changes = [
			{ date: period.startDate ?? PROFILE_FROM_BEGINNING_DATE, profileId: period.profileId },
		];
		if (period.endDate && defaultProfileId) {
			const after = dayAfter(period.endDate);
			const next = periods[index + 1];
			if (!next || (next.startDate ?? PROFILE_FROM_BEGINNING_DATE) > after)
				changes.push({ date: after, profileId: defaultProfileId });
		}
		return changes;
	});
}

/** First day on which two change histories differ; null when they are the same. */
export function firstProfileDifference(
	previous: { date: string; profileId: string }[],
	next: { date: string; profileId: string }[],
) {
	const key = (change: { date: string; profileId: string }) => `${change.date}:${change.profileId}`;
	const before = new Set(previous.map(key));
	const after = new Set(next.map(key));
	return (
		[
			...previous.filter(change => !after.has(key(change))),
			...next.filter(change => !before.has(key(change))),
		]
			.map(change => change.date)
			.toSorted()[0] ?? null
	);
}
