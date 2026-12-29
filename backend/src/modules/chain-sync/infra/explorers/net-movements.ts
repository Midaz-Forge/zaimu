import type { ChainMovement, ChainToken } from "../../domain/explorer";

/** Exact decimal of an amount in base units, without trailing zeros. */
export function formatUnits(value: bigint, decimals: number): string {
	const digits = value.toString().padStart(decimals + 1, "0");
	const integer = digits.slice(0, digits.length - decimals);
	const fraction = digits.slice(digits.length - decimals).replace(/0+$/, "");
	return fraction ? `${integer}.${fraction}` : integer;
}

export const shortContract = (contract: string) =>
	contract.length > 12 ? `${contract.slice(0, 6)}…${contract.slice(-4)}` : contract;

/** Contracts choose their own names: control characters go and the length is bounded. */
export function tokenLabel(value: unknown, contract: string): string {
	const label = typeof value === "string" ? value.replace(/\p{C}/gu, "").trim().slice(0, 100) : "";
	return label || shortContract(contract);
}

/** Sums what a transaction moved, net per token and counterparty. */
export class NetMovements {
	private readonly entries = new Map<
		string,
		{ counterparty: string | null; token: ChainToken; total: bigint }
	>();

	/** Positive amounts enter the address and negative ones leave it. */
	add(token: ChainToken, counterparty: string | null, amount: bigint) {
		const key = JSON.stringify([token.contract, counterparty]);
		const entry = this.entries.get(key);
		if (entry) entry.total += amount;
		else this.entries.set(key, { counterparty, token, total: amount });
	}

	/** Transfer between two parties as seen by `address`; one to itself moves nothing. */
	transfer(token: ChainToken, address: string, from: string, to: string, amount: bigint) {
		if (from === to) return;
		if (to === address) this.add(token, from || null, amount);
		else if (from === address) this.add(token, to || null, -amount);
	}

	list(): ChainMovement[] {
		return [...this.entries.values()]
			.filter(entry => entry.total !== 0n)
			.map(({ counterparty, token, total }) => ({
				amount: formatUnits(total < 0n ? -total : total, token.decimals),
				counterparty,
				direction: total < 0n ? "OUT" : "IN",
				token,
			}));
	}
}
