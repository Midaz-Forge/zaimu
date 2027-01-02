import type {
	GetCryptoAssetsByCodeNetworkQuotesResponse,
	GetCryptoAssetsByCodeQuotesResponse,
	GetCryptoAssetsReviewProposalsResponse,
} from "@/lib/api";

export type CryptoAssetQuote = GetCryptoAssetsByCodeQuotesResponse[number];
export type CryptoAssetReviewProposal = GetCryptoAssetsReviewProposalsResponse[number];
export type AdminCryptoNetworkAssetQuote = GetCryptoAssetsByCodeNetworkQuotesResponse[number];

/** Where the price of an asset comes from on one network, always replacing the asset-level source. */
export type NetworkQuoteSource = "MANUAL" | "PEG" | "REFERENCE";
