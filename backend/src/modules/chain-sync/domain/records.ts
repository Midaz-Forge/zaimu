import { toUnits } from "./decimal";
import type { ChainActivity, ChainMovement, ChainNetwork } from "./explorer";

/** Key of the native coin where a contract is expected. */
export const NATIVE_CONTRACT = "native";

export interface PlannedMovement extends ChainMovement {
	identity: string;
}

/**
 * Stable identity of each movement of a transaction, so a page read twice records nothing twice.
 * Repeated keys (the same token to the same party) are numbered in the explorer's order.
 */
export function planMovements(activity: ChainActivity): PlannedMovement[] {
	if (activity.failed) return [];
	const seen = new Map<string, number>();
	return activity.movements.map(movement => {
		const key = [
			activity.hash,
			movement.direction,
			movement.token.contract ?? NATIVE_CONTRACT,
			movement.counterparty ?? "",
		].join("|");
		const repeat = seen.get(key) ?? 0;
		seen.set(key, repeat + 1);
		return { ...movement, identity: repeat ? `${key}|${repeat}` : key };
	});
}

export const feeIdentity = (hash: string) => `${hash}|FEE`;

/** Opening a token account on Solana locks about 0.002 SOL, which the chain shows as SOL leaving. */
const solanaRentLimit = toUnits("0.003");
const isSolanaRent = (network: ChainNetwork, { amount, direction, token }: ChainMovement) =>
	network.coingeckoId === "solana" &&
	direction === "OUT" &&
	token.contract === null &&
	toUnits(amount) < solanaRentLimit;

/** One token out and another in is a trade; anything else has no single counterpart to pair with. */
export const isTrade = (network: ChainNetwork, movements: readonly ChainMovement[]) =>
	movements.length === 2 &&
	movements[0]!.direction !== movements[1]!.direction &&
	!movements.some(movement => isSolanaRent(network, movement));
