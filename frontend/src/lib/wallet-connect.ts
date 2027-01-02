/**
 * Browser wallet discovery over two open standards: EIP-6963 for EVM providers and Wallet Standard for
 * Solana wallets. Bitcoin has no equivalent injected standard, so it stays manual.
 */

export type WalletKind = "evm" | "solana";

export interface DiscoveredWallet {
	connect: () => Promise<WalletConnection>;
	icon?: string;
	id: string;
	kind: WalletKind;
	name: string;
}

export interface WalletConnection {
	addresses: string[];
	/** EVM decimal chain IDs of the wallet's current network. */
	chainIds: string[];
	/** Solana CAIP-2 chain references reported for the accounts. */
	chains: string[];
	kind: WalletKind;
}

interface Eip1193Provider {
	isMetaMask?: boolean;
	request(args: { method: string; params?: unknown }): Promise<unknown>;
}

interface Eip6963Detail {
	info: { icon?: string; name: string; rdns?: string; uuid: string };
	provider: Eip1193Provider;
}

interface WalletStandardAccount {
	address: string;
	chains: readonly string[];
}

interface WalletStandardWallet {
	accounts?: readonly WalletStandardAccount[];
	chains?: readonly string[];
	features?: Record<string, unknown>;
	icon?: string;
	name: string;
}

interface WalletStandardRegisterApi {
	register(...wallets: WalletStandardWallet[]): void;
	unregister(...wallets: WalletStandardWallet[]): void;
}

const isSolanaChain = (chain: string) => chain.startsWith("solana:");

const solanaChainsOf = (chains: readonly string[] | undefined) => (chains ?? []).filter(isSolanaChain);

const isSolanaWallet = (wallet: WalletStandardWallet) =>
	Boolean(wallet.features?.["standard:connect"]) &&
	(solanaChainsOf(wallet.chains).length > 0 ||
		(wallet.accounts ?? []).some(account => solanaChainsOf(account.chains).length > 0));

/** EIP-155 or CAIP chain IDs arrive as hex; the catalog stores the decimal form. */
export function decimalChainId(value: unknown): string | null {
	if (typeof value !== "string" || !/^0x[0-9a-f]+$/i.test(value)) return null;
	try {
		return BigInt(value).toString();
	} catch {
		return null;
	}
}

async function connectEvm(provider: Eip1193Provider): Promise<WalletConnection> {
	const accounts = await provider.request({ method: "eth_requestAccounts" });
	if (!Array.isArray(accounts)) throw new Error("A carteira não retornou nenhum endereço.");
	const addresses = [...new Set(accounts.filter((value): value is string => typeof value === "string"))];
	let chainIds: string[] = [];
	try {
		const chainId = decimalChainId(await provider.request({ method: "eth_chainId" }));
		if (chainId) chainIds = [chainId];
	} catch {
		// The current network is optional: the address can still be linked to networks chosen by hand.
	}
	return { addresses, chainIds, chains: [], kind: "evm" };
}

async function connectSolana(wallet: WalletStandardWallet): Promise<WalletConnection> {
	const feature = wallet.features?.["standard:connect"] as
		{ connect?: () => Promise<{ accounts?: readonly WalletStandardAccount[] }> } | undefined;
	if (typeof feature?.connect !== "function") throw new Error("Esta carteira não expõe conexão.");
	const output = await feature.connect();
	const accounts = (output?.accounts ?? wallet.accounts ?? []).filter(
		account => solanaChainsOf(account.chains).length > 0,
	);
	return {
		addresses: [...new Set(accounts.map(account => account.address))],
		chainIds: [],
		chains: [...new Set(accounts.flatMap(account => solanaChainsOf(account.chains)))],
		kind: "solana",
	};
}

/** Wallets installed in the browser, asking EIP-6963 providers and Wallet Standard wallets to announce. */
export function discoverWallets(win: Window = window, timeoutMs = 150): Promise<DiscoveredWallet[]> {
	return new Promise(resolve => {
		const evm = new Map<string, Eip6963Detail>();
		const solana = new Map<string, WalletStandardWallet>();
		const register = (...wallets: WalletStandardWallet[]) => {
			for (const wallet of wallets)
				if (wallet?.name && isSolanaWallet(wallet)) solana.set(wallet.name, wallet);
		};
		const unregister = (...wallets: WalletStandardWallet[]) => {
			for (const wallet of wallets) if (wallet?.name) solana.delete(wallet.name);
		};
		const onAnnounce = (event: Event) => {
			const detail = (event as CustomEvent<Eip6963Detail>).detail;
			if (detail?.info?.uuid && detail.provider) evm.set(detail.info.uuid, detail);
		};
		const onRegister = (event: Event) => {
			const callback = (event as CustomEvent<(api: WalletStandardRegisterApi) => void>).detail;
			if (typeof callback === "function") callback({ register, unregister });
		};
		win.addEventListener("eip6963:announceProvider", onAnnounce);
		win.addEventListener("wallet-standard:register-wallet", onRegister);
		win.dispatchEvent(new CustomEvent("eip6963:requestProvider"));
		win.dispatchEvent(new CustomEvent("wallet-standard:app-ready", { detail: { register, unregister } }));
		setTimeout(() => {
			win.removeEventListener("eip6963:announceProvider", onAnnounce);
			win.removeEventListener("wallet-standard:register-wallet", onRegister);
			const wallets: DiscoveredWallet[] = [...evm.values()].map(({ info, provider }) => ({
				connect: () => connectEvm(provider),
				icon: info.icon || undefined,
				id: `evm:${info.rdns ?? info.uuid}`,
				kind: "evm",
				name: info.name,
			}));
			const legacy = (win as Window & { ethereum?: Eip1193Provider }).ethereum;
			if (!evm.size && legacy)
				wallets.push({
					connect: () => connectEvm(legacy),
					id: "evm:injected",
					kind: "evm",
					name: legacy.isMetaMask ? "MetaMask" : "Carteira do navegador",
				});
			for (const wallet of solana.values())
				wallets.push({
					connect: () => connectSolana(wallet),
					icon: wallet.icon || undefined,
					id: `solana:${wallet.name}`,
					kind: "solana",
					name: wallet.name,
				});
			resolve(wallets);
		}, timeoutMs);
	});
}

/**
 * Catalog networks a connection makes relevant: the wallet's current EVM chain, or the Solana network
 * when a Solana wallet reports a mainnet-family account. The wallet never reveals every network it uses.
 */
export function walletNetworkIds(
	connection: WalletConnection,
	networks: readonly { chainId: string | null; coingeckoId: string | null; id: string }[],
): string[] {
	if (connection.kind === "evm")
		return networks
			.filter(network => network.chainId !== null && connection.chainIds.includes(network.chainId))
			.map(network => network.id);
	if (!connection.chains.some(isSolanaChain)) return [];
	// Wallet Standard names the Solana chain under the "solana" namespace, the CoinGecko id of the network.
	return networks.filter(network => network.coingeckoId === "solana").map(network => network.id);
}

export function walletConnectError(error: unknown): string {
	const code = (error as { code?: unknown } | null)?.code;
	const message = error instanceof Error ? error.message : "";
	if (code === 4001 || /reject|denied|recus/i.test(message)) return "Conexão recusada na carteira.";
	return message || "Não foi possível conectar a carteira.";
}
