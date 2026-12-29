import { describe, expect, test } from "bun:test";
import { chainFamily, normalizeChainAddress, tronAccountHex, tronAddress } from "./address";

const network = (coingeckoId: string | null, chainId: string | null = null, id = "network") => ({
	chainId,
	coingeckoId,
	id,
});
const bitcoin = network("ordinals");
const evm = network("ethereum", "1");
const solana = network("solana");
const stellar = network("stellar");
const tron = network("tron");

test("the family comes from the chain id, the CoinGecko id or the seeded id", () => {
	expect(chainFamily(evm)).toBe("evm");
	expect(chainFamily(bitcoin)).toBe("bitcoin");
	expect(chainFamily(network(null, null, "crypto-network-tron"))).toBe("tron");
	expect(chainFamily(network(null, null, "crypto-network-litecoin"))).toBeNull();
});

describe("published addresses", () => {
	test.each([
		// BIP-173 and BIP-350 vectors, the genesis output and a P2SH example.
		[bitcoin, "1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa"],
		[bitcoin, "3J98t1WpEZ73CNmQviecrnyiWrnqRhWNLy"],
		[bitcoin, "bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4"],
		[bitcoin, "bc1qrp33g0q5c5txsp9arysrx4k6zdkfs4nce4xj0gdcccefvpysxf3qccfmv3"],
		[bitcoin, "bc1p0xlxvlhemja6c4dqv22uapctqupfhlxm9h8z3k2e72q4k9hcz7vqzk5jj0"],
		[solana, "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM"],
		[solana, "11111111111111111111111111111111"],
		[stellar, "GA5XIGA5C7QTPTWXQHY6MCJRMTRZDOSHR6EFIBNDQTCQHG262N4GGKTM"],
		[tron, "TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t"],
	])("%# is valid", (target, address) => {
		expect(normalizeChainAddress(target, `  ${address}\n`)).toBe(address);
	});

	test("case-insensitive formats are normalized to lowercase", () => {
		expect(normalizeChainAddress(evm, "0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045")).toBe(
			"0xd8da6bf26964af9d7eed9e03e53415d37aa96045",
		);
		expect(normalizeChainAddress(bitcoin, "BC1QW508D6QEJXTDG4Y5R3ZARVARY0C5XW7KV8F3T4")).toBe(
			"bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4",
		);
	});
});

test.each([
	[bitcoin, "1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNb"],
	[bitcoin, "bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t5"],
	[bitcoin, "bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3T4"],
	[bitcoin, "tb1qw508d6qejxtdg4y5r3zarvary0c5xw7kxpjzsx"],
	[bitcoin, "TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t"],
	[evm, "d8da6bf26964af9d7eed9e03e53415d37aa96045"],
	[evm, "0xd8da6bf26964af9d7eed9e03e53415d37aa9604"],
	[solana, "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zY"],
	[solana, "0WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM"],
	[stellar, "GA5XIGA5C7QTPTWXQHY6MCJRMTRZDOSHR6EFIBNDQTCQHG262N4GGKTA"],
	[tron, "TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6u"],
	[tron, "41a614f803b6fd780986a42c78ec9c7f77e6ded13c"],
	[tron, ""],
])("%# is rejected", (target, address) => {
	expect(normalizeChainAddress(target, address)).toBeNull();
});

test("an unknown family accepts only plausible text", () => {
	const unknown = network("cardano");
	expect(normalizeChainAddress(unknown, ` ${"a".repeat(20)} `)).toBe("a".repeat(20));
	for (const text of ["a".repeat(19), "a".repeat(121), `${"a".repeat(20)} b`, `${"a".repeat(20)}é`])
		expect(normalizeChainAddress(unknown, text)).toBeNull();
});

test("Tron addresses convert between their two forms", () => {
	const hex = "a614f803b6fd780986a42c78ec9c7f77e6ded13c";
	expect(tronAddress(`41${hex}`)).toBe("TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t");
	expect(tronAccountHex("TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t")).toBe(hex);
});
