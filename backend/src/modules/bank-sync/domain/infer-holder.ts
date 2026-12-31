import { normalizeTaxId } from "./tax-id-hash";

export interface PartyMovement {
	amount: number;
	/** Epoch milliseconds. */
	at: number;
	partyTaxId: string | null;
}
const TOLERANCE = 60_000;

/**
 * Whose account this is, read from the other side: the document that other connections name in movements mirroring
 * this account's (opposite value, at most a minute apart). `counted` is how many movements agree; null when they
 * disagree or fewer than two exist, since a single coincidence proves nothing.
 */
export function inferHolder(own: readonly PartyMovement[], others: readonly PartyMovement[]) {
	const counts = new Map<string, number>();
	for (const movement of own) {
		const mirrored = others.filter(
			other => other.amount === -movement.amount && Math.abs(other.at - movement.at) <= TOLERANCE,
		);
		const taxId = mirrored.length === 1 ? normalizeTaxId(mirrored[0]!.partyTaxId) : null;
		if (taxId) counts.set(taxId, (counts.get(taxId) ?? 0) + 1);
	}
	const [[taxId, counted] = [null, 0], ...rest] = counts;
	return taxId && counted > 1 && !rest.length ? { counted, taxId } : null;
}
