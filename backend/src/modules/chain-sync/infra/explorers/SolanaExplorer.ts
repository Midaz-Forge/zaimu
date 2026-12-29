import { chainFamily } from "../../domain/address";
import {
	type ChainActivity,
	type ChainBalance,
	type ChainExplorer,
	type ChainNetwork,
	type ChainPage,
	type ChainToken,
	ExplorerError,
} from "../../domain/explorer";
import { readPosition } from "./aligned-windows";
import {
	count,
	type ExplorerHttp,
	instant,
	invalidResponse,
	isRaw,
	type Raw,
	raw,
	rows,
	text,
	units,
} from "./http";
import { formatUnits, NetMovements, shortContract } from "./net-movements";

const defaultUrl = "https://api.mainnet-beta.solana.com";
const native: ChainToken = { contract: null, decimals: 9, name: "Solana", symbol: "SOL" };
const tokenPrograms = [
	"TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA",
	"TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb",
];
/** About a minute, so every node behind the public endpoint already has the slot. */
const slotMargin = 150;
const signaturesPerRequest = 1000;
const transactionsPerPage = 50;
const maxSignatures = 20_000;
const maxTokenAccounts = 1000;

interface Signature {
	signature: string;
	slot: number;
	index: number;
	failed: boolean;
}

/** Node behind, long-term storage unavailable or limits answered inside a successful response. */
const busy = (body: unknown) =>
	isRaw(body) &&
	isRaw(body.error) &&
	["-32004", "-32005", "-32014", "-32016", "-32019", "-32429", "-32603", "429"].includes(
		String(body.error.code),
	);

/**
 * Signatures are listed newest first and per account, and a token transfer may name only the token account. So
 * each sync lists the owner and its token accounts back to the cursor, then reads the transactions oldest first.
 */
export class SolanaExplorer implements ChainExplorer {
	readonly id = "solana-rpc";
	constructor(
		private readonly http: ExplorerHttp,
		private readonly env: Record<string, string | undefined> = process.env,
	) {}

	supports(network: ChainNetwork): boolean {
		return chainFamily(network) === "solana";
	}

	async *activity(
		_network: ChainNetwork,
		address: string,
		cursor: string | null,
	): AsyncGenerator<ChainPage> {
		const from = readPosition(cursor);
		const final = count(await this.rpc("getSlot", [{ commitment: "finalized" }])) - slotMargin;
		if (final < from) return;
		const accounts = new Set((await this.tokenAccounts(address)).map(account => account.pubkey));
		if (accounts.size > maxTokenAccounts)
			throw new ExplorerError("Este endereço tem contas de token demais para sincronizar", false);
		const pending = new Map<string, Signature>();
		await this.signatures(address, true, from, final, pending);
		for (const account of accounts) await this.signatures(account, false, from, final, pending);

		let start = from;
		while (pending.size) {
			// A page ends at a slot border.
			const slots = [...pending.values()].map(item => item.slot).sort((a, b) => a - b);
			const through = slots[Math.min(transactionsPerPage, slots.length) - 1]!;
			const read: { activity: ChainActivity | null; item: Signature }[] = [];
			for (;;) {
				// Discovered accounts may add signatures to this same page.
				const ready = [...pending.values()].filter(item => item.slot <= through);
				if (!ready.length) break;
				for (const item of ready) {
					pending.delete(item.signature);
					const transaction = await this.transaction(item.signature);
					// Closed token accounts are only known by the transactions that used them.
					for (const account of ownedTokenAccounts(transaction, address)) {
						if (accounts.has(account)) continue;
						accounts.add(account);
						const known = new Set(read.map(entry => entry.item.signature)).add(item.signature);
						await this.signatures(account, false, start, final, pending, known);
					}
					read.push({
						activity: solanaActivity(transaction, address, accounts, item.signature),
						item,
					});
				}
			}
			read.sort((a, b) => a.item.slot - b.item.slot || a.item.index - b.item.index);
			start = through + 1;
			yield {
				activities: read.flatMap(entry => entry.activity ?? []),
				cursor: String(start),
			};
		}
		if (start <= final) yield { activities: [], cursor: String(final + 1) };
	}

	async balances(
		_network: ChainNetwork,
		address: string,
		contracts: readonly string[],
	): Promise<ChainBalance[]> {
		const lamports = units(
			raw(await this.rpc("getBalance", [address, { commitment: "finalized" }])).value,
		);
		const balances: ChainBalance[] = [{ amount: formatUnits(lamports, native.decimals), contract: null }];
		if (!contracts.length) return balances;
		const totals = new Map<string, { amount: bigint; decimals: number }>();
		for (const { amount, decimals, mint } of await this.tokenAccounts(address))
			totals.set(mint, { amount: (totals.get(mint)?.amount ?? 0n) + amount, decimals });
		for (const contract of contracts) {
			const total = totals.get(contract);
			balances.push({ amount: total ? formatUnits(total.amount, total.decimals) : "0", contract });
		}
		return balances;
	}

	private async rpc(method: string, params: unknown[]): Promise<unknown> {
		const body = raw(
			await this.http.json(this.env.SOLANA_RPC_URL || defaultUrl, {
				body: { id: 1, jsonrpc: "2.0", method, params },
				busy,
				spacingMs: 250,
			}),
		);
		if (body.error) throw new ExplorerError("O explorador da rede recusou a consulta", false);
		return body.result;
	}

	private async tokenAccounts(address: string) {
		const accounts: { amount: bigint; decimals: number; mint: string; pubkey: string }[] = [];
		for (const programId of tokenPrograms) {
			const result = raw(
				await this.rpc("getTokenAccountsByOwner", [
					address,
					{ programId },
					{ commitment: "finalized", encoding: "jsonParsed" },
				]),
			);
			for (const { account, pubkey } of rows(result.value)) {
				const info = raw(raw(raw(raw(account).data).parsed).info);
				const amount = raw(info.tokenAmount);
				accounts.push({
					amount: units(amount.amount),
					decimals: count(amount.decimals),
					mint: text(info.mint),
					pubkey: text(pubkey),
				});
			}
		}
		return accounts;
	}

	/** Adds to `found` the signatures of an account between the two slots. */
	private async signatures(
		account: string,
		owner: boolean,
		from: number,
		final: number,
		found: Map<string, Signature>,
		known?: ReadonlySet<string>,
	) {
		for (let before: string | undefined; ;) {
			const page = rows(
				await this.rpc("getSignaturesForAddress", [
					account,
					{ before, commitment: "finalized", limit: signaturesPerRequest, minContextSlot: final },
				]),
			);
			for (const data of page) {
				const slot = count(data.slot);
				if (slot < from) return;
				const signature = text(data.signature);
				before = signature;
				const failed = data.err !== null && data.err !== undefined;
				// The payer signs and is listed under the owner: a failure seen only by a token account did nothing.
				if (slot > final || known?.has(signature) || (failed && !owner)) continue;
				const index = data.transactionIndex === undefined ? 0 : count(data.transactionIndex ?? 0);
				found.set(signature, { failed, index, signature, slot });
			}
			if (found.size > maxSignatures)
				throw new ExplorerError("O histórico deste endereço é grande demais para sincronizar", false);
			if (page.length < signaturesPerRequest) return;
		}
	}

	private async transaction(signature: string): Promise<Raw> {
		const result = await this.rpc("getTransaction", [
			signature,
			{ commitment: "finalized", encoding: "json", maxSupportedTransactionVersion: 1 },
		]);
		// A listed transaction the node cannot return must be retried, never skipped.
		return raw(result);
	}
}

function accountKeys(transaction: Raw): string[] {
	const message = raw(raw(transaction.transaction).message);
	const loaded = raw(transaction.meta).loadedAddresses;
	const lookup: Raw = isRaw(loaded) ? loaded : {};
	return [message.accountKeys, lookup.writable, lookup.readonly].flatMap(keys =>
		Array.isArray(keys) ? keys.map(text) : [],
	);
}

const tokenBalances = (transaction: Raw, field: "postTokenBalances" | "preTokenBalances") => {
	const list = raw(transaction.meta)[field];
	return list === null || list === undefined ? [] : rows(list);
};

function ownedTokenAccounts(transaction: Raw, address: string): string[] {
	const keys = accountKeys(transaction);
	return [
		...tokenBalances(transaction, "preTokenBalances"),
		...tokenBalances(transaction, "postTokenBalances"),
	]
		.filter(balance => balance.owner === address)
		.map(balance => text(keys[count(balance.accountIndex)]));
}

/** The other side is known only when a single party changed in the opposite direction. */
function opposite(changes: Map<string, bigint>, address: string): string | null {
	const own = changes.get(address) ?? 0n;
	const others = [...changes].filter(([party, change]) => party !== address && change * own < 0n);
	return others.length === 1 ? others[0]![0] : null;
}

/** Balance changes, not instructions: they cover any program. The fee is returned apart from the SOL movement. */
export function solanaActivity(
	transaction: Raw,
	address: string,
	tokenAccounts: ReadonlySet<string>,
	hash: string,
): ChainActivity | null {
	const meta = raw(transaction.meta);
	const keys = accountKeys(transaction);
	const fee = units(meta.fee);
	const paid = keys[0] === address;
	const failed = meta.err !== null && meta.err !== undefined;
	const net = new NetMovements();
	if (!failed) {
		const { postBalances: post, preBalances: pre } = meta;
		if (
			!Array.isArray(pre) ||
			!Array.isArray(post) ||
			pre.length !== keys.length ||
			post.length !== pre.length
		)
			throw invalidResponse();
		const lamports = new Map(
			keys.map((key, index) => [key, units(post[index]) - units(pre[index]) + (index ? 0n : fee)]),
		);
		net.add(native, opposite(lamports, address), lamports.get(address) ?? 0n);

		const mints = new Map<string, { changes: Map<string, bigint>; decimals: number }>();
		for (const [field, sign] of [
			["preTokenBalances", -1n],
			["postTokenBalances", 1n],
		] as const)
			for (const balance of tokenBalances(transaction, field)) {
				const mint = text(balance.mint);
				const amount = raw(balance.uiTokenAmount);
				const account = text(keys[count(balance.accountIndex)]);
				// Old transactions do not name the owner.
				const owner = balance.owner
					? text(balance.owner)
					: tokenAccounts.has(account)
						? address
						: account;
				let entry = mints.get(mint);
				if (!entry) {
					entry = { changes: new Map(), decimals: count(amount.decimals) };
					mints.set(mint, entry);
				}
				entry.changes.set(owner, (entry.changes.get(owner) ?? 0n) + sign * units(amount.amount));
			}
		for (const [mint, { changes, decimals }] of mints) {
			// The RPC has no token metadata.
			const label = shortContract(mint);
			net.add(
				{ contract: mint, decimals, name: label, symbol: label },
				opposite(changes, address),
				changes.get(address) ?? 0n,
			);
		}
	}
	const movements = net.list();
	if (!paid && !movements.length) return null;
	return {
		at: instant(count(transaction.blockTime) * 1000),
		failed,
		fee: paid ? formatUnits(fee, native.decimals) : null,
		hash,
		movements,
	};
}
