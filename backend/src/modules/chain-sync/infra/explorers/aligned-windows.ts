import { ExplorerError } from "../../domain/explorer";
import { invalidResponse } from "./http";

/** `position` orders the chain (block, ledger or block time); a transaction never spans two positions. */
export interface Positioned {
	position: number;
}

export interface ListingPage<T extends Positioned> {
	/** Ascending by position. */
	rows: T[];
	/** Continues the same range; null when it ended. */
	next: string | null;
}

/** Reads positions `from` to `to`, both included, oldest first. */
export type ReadListing<T extends Positioned> = (
	from: number,
	to: number,
	next: string | null,
) => Promise<ListingPage<T>>;

/** One listing read ahead: `rows` is complete up to `through`. */
class Listing<T extends Positioned> {
	private rows: T[] = [];
	through = -1;
	constructor(private readonly read: ReadListing<T>) {}

	async fill(from: number, to: number) {
		if (this.through >= from) return;
		const rows: T[] = [];
		let next: string | null = null;
		do {
			const page: ListingPage<T> = await this.read(from, to, next);
			for (const row of page.rows) {
				if (row.position < (rows.at(-1)?.position ?? from) || row.position > to)
					throw invalidResponse();
				rows.push(row);
			}
			if (page.next !== null && page.next === next) throw invalidResponse();
			next = page.next;
			// A page may end inside its last position: continue only while it has no earlier, complete one.
		} while (next !== null && !(rows.length && rows.at(-1)!.position > rows[0]!.position));
		this.through = next === null ? to : rows.at(-1)!.position - 1;
		this.rows = rows.filter(row => row.position <= this.through);
	}

	take(through: number): T[] {
		const end = this.rows.findIndex(row => row.position > through);
		return this.rows.splice(0, end < 0 ? this.rows.length : end);
	}
}

/**
 * Merges listings that describe the same transactions. Each window covers whole positions in every listing,
 * so a transaction is never split and the position after `through` is a safe place to resume.
 */
export async function* alignedWindows<T extends Positioned>(
	reads: ReadListing<T>[],
	from: number,
	to: number,
): AsyncGenerator<{ rows: T[]; through: number }> {
	const listings = reads.map(read => new Listing(read));
	for (let start = from; start <= to;) {
		await Promise.all(listings.map(listing => listing.fill(start, to)));
		const through = Math.min(...listings.map(listing => listing.through));
		yield { rows: listings.flatMap(listing => listing.take(through)), through };
		start = through + 1;
	}
}

/** Cursors are the next position to read. */
export function readPosition(cursor: string | null): number {
	if (cursor === null) return 0;
	const position = /^\d{1,16}$/.test(cursor) ? Number(cursor) : Number.NaN;
	if (!Number.isSafeInteger(position))
		throw new ExplorerError("Ponto de retomada da sincronização inválido", false);
	return position;
}
