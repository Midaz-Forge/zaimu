import { describe, expect, test } from "bun:test";
import type { ChainMovement } from "./explorer";
import { isTrade, planMovements } from "./records";

const solana = { chainId: null, coingeckoId: "solana", id: "sol" };
const sol = { contract: null, decimals: 9, name: "Solana", symbol: "SOL" };
const token = { contract: "mint", decimals: 6, name: "Token", symbol: "TKN" };
const move = (direction: "IN" | "OUT", moved: ChainMovement["token"], amount: string): ChainMovement => ({
	amount,
	counterparty: null,
	direction,
	token: moved,
});

describe("isTrade", () => {
	test("the rent of a new Solana token account is not the price of the token", () => {
		const received = move("IN", token, "5");
		expect(isTrade(solana, [move("OUT", sol, "0.00203928"), received])).toBe(false);
		expect(isTrade(solana, [move("OUT", sol, "0.5"), received])).toBe(true);
	});
	test("needs one side each way", () => {
		expect(isTrade(solana, [move("IN", token, "1"), move("IN", sol, "1")])).toBe(false);
		expect(isTrade(solana, [move("OUT", token, "1")])).toBe(false);
	});
});

describe("planMovements", () => {
	const activity = { at: "2026-01-01T00:00:00Z", failed: false, fee: null, hash: "h" };
	test("numbers repeated movements and drops those of a failed transaction", () => {
		const movements = [move("IN", token, "1"), move("IN", token, "2")];
		const ids = planMovements({ ...activity, movements }).map(movement => movement.identity);
		expect(new Set(ids).size).toBe(2);
		expect(planMovements({ ...activity, failed: true, movements })).toEqual([]);
	});
});
