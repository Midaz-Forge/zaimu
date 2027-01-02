import type { GetCryptoAssetsResponse } from "@/lib/api";

export type StoredCryptoAsset = GetCryptoAssetsResponse[number];

/** Where the price of an asset comes from. */
export type QuoteSource = "MANUAL" | "MARKET" | "PEG" | "REFERENCE";
