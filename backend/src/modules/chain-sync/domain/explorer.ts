/** Identity of a network as explorers need it; ids come from the network catalog. */
export interface ChainNetwork {
	id: string;
	/** EIP-155 chain id as text; null for non-EVM networks. */
	chainId: string | null;
	coingeckoId: string | null;
}

/** Token of a movement; `contract` is null for the network's native coin. */
export interface ChainToken {
	contract: string | null;
	/** As the contract declares it: never proof of identity, fake tokens copy known symbols. */
	symbol: string;
	name: string;
	decimals: number;
}

export interface ChainMovement {
	direction: "IN" | "OUT";
	token: ChainToken;
	/** Positive exact decimal in token units (not base units). */
	amount: string;
	/** Other side; null when the network has no single one (e.g. Bitcoin inputs). */
	counterparty: string | null;
}

/** Everything one confirmed transaction did to one address. */
export interface ChainActivity {
	hash: string;
	/** ISO 8601 instant of the block. */
	at: string;
	failed: boolean;
	/** Native coin fee as an exact decimal, only when this address paid it. Never included in `movements`. */
	fee: string | null;
	/** Net per token and counterparty; empty for fee-only transactions such as approvals. */
	movements: ChainMovement[];
}

export interface ChainPage {
	activities: ChainActivity[];
	/** Resumes after this page. Opaque to the engine, stored only once the page is persisted. */
	cursor: string;
}

export interface ChainBalance {
	contract: string | null;
	amount: string;
}

/** One data source. It receives only a public address, never anything about the user. */
export interface ChainExplorer {
	readonly id: string;
	/** False also when the source needs a server key that is not configured. */
	supports(network: ChainNetwork): boolean;
	/**
	 * Oldest first, finalized transactions only, each transaction whole within a single page.
	 * Re-reading from a cursor may repeat transactions but never skip one.
	 */
	activity(network: ChainNetwork, address: string, cursor: string | null): AsyncIterable<ChainPage>;
	/** Current balances of the native coin (contract null) and the given contracts; omits what it cannot read. */
	balances(network: ChainNetwork, address: string, contracts: readonly string[]): Promise<ChainBalance[]>;
}

/** Failure with a message that is safe to show; never carries the request URL, which may hold a key. */
export class ExplorerError extends Error {
	constructor(
		message: string,
		readonly retryable: boolean,
	) {
		super(message);
		this.name = "ExplorerError";
	}
}
