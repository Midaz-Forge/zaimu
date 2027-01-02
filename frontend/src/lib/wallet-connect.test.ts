import { describe, expect, test } from "bun:test";
import {
	decimalChainId,
	discoverWallets,
	walletConnectError,
	type WalletConnection,
	walletNetworkIds,
} from "./wallet-connect";

const solanaChain = "solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp";

class FakeWindow extends EventTarget {
	ethereum?: { isMetaMask?: boolean; request(args: { method: string }): Promise<unknown> };
}

const networks = [
	{ chainId: "1", coingeckoId: "ethereum", id: "eth" },
	{ chainId: "8453", coingeckoId: "base", id: "base" },
	{ chainId: null, coingeckoId: "solana", id: "sol" },
	{ chainId: null, coingeckoId: "bitcoin", id: "btc" },
];

describe("walletNetworkIds", () => {
	test("selects the catalog network of the EVM chain the wallet is on", () => {
		const connection: WalletConnection = {
			addresses: ["0x1"],
			chainIds: ["8453"],
			chains: [],
			kind: "evm",
		};
		expect(walletNetworkIds(connection, networks)).toEqual(["base"]);
	});

	test("selects the Solana network for a Solana wallet account", () => {
		const connection: WalletConnection = {
			addresses: ["DY"],
			chainIds: [],
			chains: [solanaChain],
			kind: "solana",
		};
		expect(walletNetworkIds(connection, networks)).toEqual(["sol"]);
	});

	test("returns nothing when the wallet reports no known network", () => {
		expect(
			walletNetworkIds({ addresses: ["0x1"], chainIds: ["999999"], chains: [], kind: "evm" }, networks),
		).toEqual([]);
	});
});

describe("discoverWallets", () => {
	test("finds EIP-6963 providers and connects through them", async () => {
		const win = new FakeWindow();
		win.addEventListener("eip6963:requestProvider", () => {
			win.dispatchEvent(
				new CustomEvent("eip6963:announceProvider", {
					detail: {
						info: {
							icon: "data:image/svg+xml;base64,AA==",
							name: "MetaMask",
							rdns: "io.metamask",
							uuid: "uuid-1",
						},
						provider: {
							async request({ method }: { method: string }) {
								if (method === "eth_requestAccounts") return ["0xAbC"];
								if (method === "eth_chainId") return "0x1";
								throw new Error(method);
							},
						},
					},
				}),
			);
		});
		const [wallet] = await discoverWallets(win as unknown as Window, 5);
		expect(wallet).toMatchObject({
			icon: "data:image/svg+xml;base64,AA==",
			kind: "evm",
			name: "MetaMask",
		});
		expect(await wallet!.connect()).toEqual({
			addresses: ["0xAbC"],
			chainIds: ["1"],
			chains: [],
			kind: "evm",
		});
	});

	test("falls back to an injected provider when nothing announces over EIP-6963", async () => {
		const win = new FakeWindow();
		win.ethereum = {
			isMetaMask: true,
			async request({ method }) {
				if (method === "eth_requestAccounts") return ["0xDef"];
				throw new Error(method);
			},
		};
		const wallets = await discoverWallets(win as unknown as Window, 5);
		expect(wallets.map(wallet => [wallet.kind, wallet.name])).toEqual([["evm", "MetaMask"]]);
		expect(await wallets[0]!.connect()).toEqual({
			addresses: ["0xDef"],
			chainIds: [],
			chains: [],
			kind: "evm",
		});
	});

	test("finds Wallet Standard Solana wallets and connects through standard:connect", async () => {
		const win = new FakeWindow();
		win.addEventListener("wallet-standard:app-ready", event => {
			const { register } = (event as CustomEvent<{ register(...wallets: unknown[]): void }>).detail;
			register({
				chains: [solanaChain],
				features: {
					"standard:connect": {
						async connect() {
							return {
								accounts: [{ address: "DYz", chains: [solanaChain] }],
							};
						},
					},
				},
				name: "Phantom",
			});
		});
		const wallets = await discoverWallets(win as unknown as Window, 5);
		expect(wallets.map(wallet => [wallet.kind, wallet.name])).toEqual([["solana", "Phantom"]]);
		expect(await wallets[0]!.connect()).toEqual({
			addresses: ["DYz"],
			chainIds: [],
			chains: [solanaChain],
			kind: "solana",
		});
	});

	test("ignores Wallet Standard wallets without a connect feature or Solana chain", async () => {
		const win = new FakeWindow();
		win.addEventListener("wallet-standard:app-ready", event => {
			const { register } = (event as CustomEvent<{ register(...wallets: unknown[]): void }>).detail;
			register({ chains: [solanaChain], features: {}, name: "Sem conexão" });
			register({
				chains: ["eip155:1"],
				features: { "standard:connect": { connect: async () => ({ accounts: [] }) } },
				name: "Sem Solana",
			});
		});
		expect(await discoverWallets(win as unknown as Window, 5)).toEqual([]);
	});
});

describe("decimalChainId", () => {
	test("converts hex chain IDs and rejects other values", () => {
		expect(decimalChainId("0x1")).toBe("1");
		expect(decimalChainId("0x2105")).toBe("8453");
		expect(decimalChainId("1")).toBeNull();
		expect(decimalChainId(undefined)).toBeNull();
	});
});

describe("walletConnectError", () => {
	test("translates user rejection and keeps other messages", () => {
		expect(walletConnectError({ code: 4001, message: "User rejected the request." })).toBe(
			"Conexão recusada na carteira.",
		);
		expect(walletConnectError(new Error("Carteira bloqueada"))).toBe("Carteira bloqueada");
		expect(walletConnectError(null)).toBe("Não foi possível conectar a carteira.");
	});
});
