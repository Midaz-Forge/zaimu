import type { GetCryptoAssetsByCodeQuotesResponse, GetCryptoAssetsReviewProposalsResponse } from "@/lib/api";

export type CryptoAssetQuote = GetCryptoAssetsByCodeQuotesResponse[number];
export type CryptoAssetReviewProposal = GetCryptoAssetsReviewProposalsResponse[number];
