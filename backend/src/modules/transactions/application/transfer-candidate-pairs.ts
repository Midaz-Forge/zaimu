import { transferSuggestionTimeSeconds } from "~/modules/transaction-imports/domain/transfer-suggestions";

interface Candidate {
	amount: number;
	date: Date | string;
	destinationFinancialAccountId: string | null;
	id: string;
	originFinancialAccountId: string | null;
	time?: string | null;
	type: string;
}

/**
 * Preserve original pair order while visiting only compatible day/time/value buckets. Times must be within one
 * minute; a missing time falls back to the day only between two imported movements, as statement review does.
 */
export function transferCandidatePairs<T extends Candidate>(
	candidates: T[],
	rejected: ReadonlySet<string>,
	importedIds: ReadonlySet<string>,
) {
	// A slot is a minute of the day, every imported movement of the day or only the imported ones without time.
	const buckets = new Map<string, Map<string | null, number[]>>();
	const times = candidates.map(candidate => transferSuggestionTimeSeconds(candidate.time));
	const dates = candidates.map(candidate => new Date(candidate.date).toISOString().slice(0, 10));
	const key = (date: string, amount: number, type: string, slot: number | "imported" | "untimed") =>
		JSON.stringify([date, amount, type, slot]);
	const accountOf = (candidate: T) =>
		candidate.type === "INCOME"
			? candidate.destinationFinancialAccountId
			: candidate.originFinancialAccountId;
	for (let index = 0; index < candidates.length; index++) {
		const candidate = candidates[index]!;
		if (!Number.isFinite(candidate.amount) || !["INCOME", "EXPENSE"].includes(candidate.type)) continue;
		const time = times[index]!;
		const slots: Array<number | "imported" | "untimed"> = time === null ? [] : [Math.floor(time / 60)];
		if (importedIds.has(candidate.id))
			slots.push(...(time === null ? (["imported", "untimed"] as const) : (["imported"] as const)));
		for (const slot of slots) {
			const bucketKey = key(dates[index]!, candidate.amount, candidate.type, slot);
			const bucket = buckets.get(bucketKey) ?? new Map<string | null, number[]>();
			const indexes = bucket.get(accountOf(candidate)) ?? [];
			indexes.push(index);
			bucket.set(accountOf(candidate), indexes);
			buckets.set(bucketKey, bucket);
		}
	}
	const result: { transaction: T; counterpart: T }[] = [];
	for (let index = 0; index < candidates.length; index++) {
		const transaction = candidates[index]!;
		const time = times[index]!;
		const imported = importedIds.has(transaction.id);
		if ((time === null && !imported) || !["INCOME", "EXPENSE"].includes(transaction.type)) continue;
		const opposite = transaction.type === "INCOME" ? "EXPENSE" : "INCOME";
		const account = accountOf(transaction);
		let slots: Array<number | "imported" | "untimed">;
		if (time === null) slots = ["imported"];
		else {
			const minute = Math.floor(time / 60);
			slots = [minute - 1, minute, minute + 1];
			if (imported) slots.push("untimed");
		}
		const matching = slots
			.flatMap(slot =>
				[...(buckets.get(key(dates[index]!, transaction.amount, opposite, slot)) ?? [])]
					.filter(([otherAccount]) => otherAccount !== account)
					.flatMap(([, indexes]) => indexes),
			)
			.filter(candidateIndex => candidateIndex > index)
			.sort((a, b) => a - b);
		for (const counterpartIndex of matching) {
			const counterpart = candidates[counterpartIndex]!;
			const counterpartTime = times[counterpartIndex]!;
			if (time !== null && counterpartTime !== null && Math.abs(time - counterpartTime) > 60) continue;
			if (!rejected.has([transaction.id, counterpart.id].sort().join(":")))
				result.push({ counterpart, transaction });
		}
	}
	return result;
}
