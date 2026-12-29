import { createHash } from "node:crypto";
import type { ChainNetwork } from "./explorer";

export type ChainFamily = "bitcoin" | "evm" | "solana" | "stellar" | "tron";

/** Identities of the seeded catalog; Bitcoin is published by CoinGecko as the `ordinals` platform. */
const families: Record<string, ChainFamily> = {
	"crypto-network-bitcoin": "bitcoin",
	"crypto-network-solana": "solana",
	"crypto-network-stellar": "stellar",
	"crypto-network-tron": "tron",
	ordinals: "bitcoin",
	solana: "solana",
	stellar: "stellar",
	tron: "tron",
};

/** Null when Zaimu does not know the address format of the network. */
export function chainFamily(network: ChainNetwork): ChainFamily | null {
	if (network.chainId) return "evm";
	return families[network.coingeckoId ?? ""] ?? families[network.id] ?? null;
}

const base58Alphabet = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
const bech32Alphabet = "qpzry9x8gf2tvdw0s3jn54khce6mua7l";
const base32Alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

const sha256 = (data: Uint8Array) => createHash("sha256").update(data).digest();
const checksum58 = (payload: Uint8Array) => sha256(sha256(payload)).subarray(0, 4);

function decodeBase58(text: string): Buffer | null {
	let value = 0n;
	for (const char of text) {
		const digit = base58Alphabet.indexOf(char);
		if (digit < 0) return null;
		value = value * 58n + BigInt(digit);
	}
	const hex = value ? value.toString(16) : "";
	const zeros = text.length - text.replace(/^1+/, "").length;
	return Buffer.concat([Buffer.alloc(zeros), Buffer.from(hex.length % 2 ? `0${hex}` : hex, "hex")]);
}

function encodeBase58(bytes: Uint8Array): string {
	let value = BigInt(`0x${Buffer.from(bytes).toString("hex") || "0"}`);
	let text = "";
	for (; value; value /= 58n) text = base58Alphabet[Number(value % 58n)] + text;
	for (const byte of bytes) {
		if (byte) break;
		text = `1${text}`;
	}
	return text;
}

/** Payload with its version byte, or null when the checksum does not match. */
function decodeBase58Check(text: string): Buffer | null {
	if (text.length > 40) return null;
	const bytes = decodeBase58(text);
	if (bytes?.length !== 25) return null;
	const payload = bytes.subarray(0, 21);
	return checksum58(payload).equals(bytes.subarray(21)) ? payload : null;
}

/** Regroups bits without padding; null when the leftover bits are not a zero padding shorter than a group. */
function regroup(values: number[], from: number, to: number): number[] | null {
	const result: number[] = [];
	let buffer = 0;
	let bits = 0;
	for (const value of values) {
		buffer = ((buffer << from) | value) & 0xfff;
		bits += from;
		if (bits >= to) {
			bits -= to;
			result.push((buffer >> bits) & ((1 << to) - 1));
		}
	}
	return bits >= from || buffer & ((1 << bits) - 1) ? null : result;
}

function bech32Checksum(values: number[]): number {
	const generator = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3];
	let checksum = 1;
	for (const value of values) {
		const top = checksum >>> 25;
		checksum = ((checksum & 0x1ffffff) << 5) ^ value;
		for (const [index, factor] of generator.entries()) if ((top >> index) & 1) checksum ^= factor;
	}
	return checksum;
}

/** Native SegWit (BIP-173, version 0) and Taproot onwards (BIP-350), mainnet only. */
function isSegwit(address: string): boolean {
	if (!address.startsWith("bc1") || address.length > 90) return false;
	const values = [...address.slice(3)].map(char => bech32Alphabet.indexOf(char));
	if (values.length < 8 || values.includes(-1)) return false;
	const version = values[0]!;
	const prefix = [3, 3, 0, 2, 3];
	if (version > 16 || bech32Checksum([...prefix, ...values]) !== (version ? 0x2bc830a3 : 1)) return false;
	const program = regroup(values.slice(1, -6), 5, 8);
	if (!program) return false;
	return version
		? program.length >= 2 && program.length <= 40
		: program.length === 20 || program.length === 32;
}

/** Ed25519 account (`G...`) with its CRC16-XModem checksum. */
function isStellarAccount(address: string): boolean {
	if (!/^G[A-Z2-7]{55}$/.test(address)) return false;
	const bytes = regroup(
		[...address].map(char => base32Alphabet.indexOf(char)),
		5,
		8,
	);
	if (bytes?.length !== 35 || bytes[0] !== 0x30) return false;
	let crc = 0;
	for (const byte of bytes.slice(0, 33)) {
		crc ^= byte << 8;
		for (let bit = 0; bit < 8; bit++) crc = (crc & 0x8000 ? (crc << 1) ^ 0x1021 : crc << 1) & 0xffff;
	}
	return crc === (bytes[33]! | (bytes[34]! << 8));
}

/** Tron APIs mix the hexadecimal (`41...`) and base58check (`T...`) forms of an address. */
export function tronAddress(value: string): string | null {
	if (/^41[0-9a-f]{40}$/i.test(value)) {
		const payload = Buffer.from(value, "hex");
		return encodeBase58(Buffer.concat([payload, checksum58(payload)]));
	}
	return decodeBase58Check(value)?.[0] === 0x41 ? value : null;
}

/** 20-byte account of a Tron address as hexadecimal, for contract call parameters. */
export function tronAccountHex(address: string): string | null {
	return decodeBase58Check(address)?.subarray(1).toString("hex") ?? null;
}

const normalizers: Record<ChainFamily, (address: string) => string | null> = {
	bitcoin: address => {
		const lower = address.toLowerCase();
		if (lower.startsWith("bc1"))
			// BIP-173 forbids mixed case.
			return (address === lower || address === address.toUpperCase()) && isSegwit(lower) ? lower : null;
		const version = decodeBase58Check(address)?.[0];
		return version === 0x00 || version === 0x05 ? address : null;
	},
	// The EIP-55 checksum needs Keccak-256, which neither the runtime nor a direct dependency provides.
	evm: address => (/^0x[0-9a-f]{40}$/i.test(address) ? address.toLowerCase() : null),
	solana: address =>
		address.length >= 32 && address.length <= 44 && decodeBase58(address)?.length === 32 ? address : null,
	stellar: address => (isStellarAccount(address) ? address : null),
	tron: address => (address.startsWith("T") ? tronAddress(address) : null),
};

/** Canonical form of a public address, or null when it is not a valid address of the network. */
export function normalizeChainAddress(network: ChainNetwork, raw: string): string | null {
	const address = raw.trim();
	const family = chainFamily(network);
	if (family) return normalizers[family](address);
	return /^[\x21-\x7e]{20,120}$/.test(address) ? address : null;
}
