import type { ChainExplorer, ChainNetwork } from "../../domain/explorer";
import { BitcoinExplorer } from "./BitcoinExplorer";
import { EvmExplorer } from "./EvmExplorer";
import { ExplorerHttp } from "./http";
import { SolanaExplorer } from "./SolanaExplorer";
import { StellarExplorer } from "./StellarExplorer";
import { TronExplorer } from "./TronExplorer";

/** Shared, so the spacing per host holds for the whole process. */
const http = new ExplorerHttp();
const explorers: ChainExplorer[] = [
	new EvmExplorer(http),
	new BitcoinExplorer(http),
	new SolanaExplorer(http),
	new TronExplorer(http),
	new StellarExplorer(http),
];

/** Null when no configured source covers the network. */
export function findExplorer(network: ChainNetwork): ChainExplorer | null {
	return explorers.find(explorer => explorer.supports(network)) ?? null;
}
