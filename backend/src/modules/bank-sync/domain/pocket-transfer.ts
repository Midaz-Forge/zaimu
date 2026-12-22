import { normalizeDescription } from "./normalize";

export type PocketDirection = "RESERVE" | "WITHDRAW";

export interface PocketTransferName {
	direction: PocketDirection;
	/** Pocket name as the bank wrote it; compare with `pocketKey`. */
	pocket: string;
}

/**
 * Banks such as Mercado Pago keep "caixinhas" outside the open finance consent: moving money into one shows up in
 * the account as an outflow ("Dinheiro reservado X") and moving it out as an inflow ("Dinheiro retirado X").
 * The direction must agree with the amount's sign, so a refund or an unrelated inflow with a similar text never matches.
 */
const PATTERNS: { direction: PocketDirection; negative: boolean; pattern: RegExp }[] = [
	{ direction: "RESERVE", negative: true, pattern: /^dinheiro reservado\s+(.+)$/iu },
	{ direction: "WITHDRAW", negative: false, pattern: /^dinheiro retirado\s+(.+)$/iu },
];

export function parsePocketTransfer(description: string, amount: number): PocketTransferName | null {
	if (!Number.isFinite(amount) || amount === 0) return null;
	const text = description.trim().replace(/\s+/g, " ");
	for (const { direction, negative, pattern } of PATTERNS) {
		const pocket = text.match(pattern)?.[1]?.trim();
		if (pocket && negative === amount < 0) return { direction, pocket };
	}
	return null;
}

/** Case, accent and spacing insensitive key shared by the bank's pocket name and the savings account name. */
export const pocketKey = normalizeDescription;
