import type { ChainAddress } from "@/hooks/use-chain-sync";

export interface AddressGroup {
	address: string;
	rows: ChainAddress[];
}

/** One entry per address value, with every network that syncs it (an EVM address serves many networks). */
export function groupAddresses(addresses: readonly ChainAddress[]): AddressGroup[] {
	const groups = new Map<string, AddressGroup>();
	for (const row of addresses) {
		const group = groups.get(row.address);
		if (group) group.rows.push(row);
		else groups.set(row.address, { address: row.address, rows: [row] });
	}
	return [...groups.values()];
}
