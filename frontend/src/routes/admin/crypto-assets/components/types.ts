import type { GetCryptoAssetsByCodeQuotesResponse, GetCryptoAssetsResponse } from "@/lib/api";

export type AdminCryptoAsset = GetCryptoAssetsResponse[number];
export type AdminCryptoAssetQuote = GetCryptoAssetsByCodeQuotesResponse[number];

/** Where the price of an asset comes from. */
export type QuoteSource = "MANUAL" | "MARKET" | "PEG" | "REFERENCE";
