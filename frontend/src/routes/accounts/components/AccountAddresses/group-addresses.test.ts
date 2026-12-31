import { describe, expect, test } from "bun:test";
import type { ChainAddress } from "@/hooks/use-chain-sync";
import { groupAddresses } from "./group-addresses";

const row = (id: string, address: string, networkId: string): ChainAddress => ({
	address,
	error: null,
	financialAccountId: "wallet",
	id,
	lastSyncedAt: null,
	networkId,
	status: "IDLE",
	supported: true,
});

describe("groupAddresses", () => {
	test("keeps rows in arrival order under one entry per address", () => {
		const groups = groupAddresses([
			row("1", "0xabc", "eth"),
			row("2", "bc1q", "btc"),
			row("3", "0xabc", "base"),
			row("4", "0xabc", "polygon"),
		]);
		expect(groups.map(group => group.address)).toEqual(["0xabc", "bc1q"]);
		expect(groups[0]!.rows.map(entry => entry.networkId)).toEqual(["eth", "base", "polygon"]);
		expect(groups[1]!.rows.map(entry => entry.networkId)).toEqual(["btc"]);
	});

	test("returns nothing for no addresses", () => {
		expect(groupAddresses([])).toEqual([]);
	});
});
