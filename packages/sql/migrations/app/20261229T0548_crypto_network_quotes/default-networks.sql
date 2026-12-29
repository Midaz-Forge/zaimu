-- Default network of the assets with a seeded network of their own; the catalog sync fills in every other asset.
INSERT INTO public."CryptoNetworkAsset" ("networkId","assetCode","native","isDefault")
SELECT network."id",known.asset,true,true
FROM (VALUES
 ('crypto-network-bitcoin','BTC'),
 ('crypto-network-ethereum','ETH'),
 ('crypto-network-solana','SOL'),
 ('crypto-network-polygon','POL'),
 ('crypto-network-bnb-chain','BNB'),
 ('crypto-network-avalanche','AVAX'),
 ('crypto-network-tron','TRX'),
 ('crypto-network-litecoin','LTC'),
 ('crypto-network-xrp-ledger','XRP'),
 ('crypto-network-cardano','ADA'),
 ('crypto-network-dogecoin','DOGE'),
 ('crypto-network-polkadot','DOT'),
 ('crypto-network-bitcoin-cash','BCH'),
 ('crypto-network-stellar','XLM'),
 ('crypto-network-cosmos','ATOM'),
 ('crypto-network-near','NEAR'),
 ('crypto-network-ton','TON'),
 ('crypto-network-sui','SUI'),
 ('crypto-network-aptos','APT')
) known(id,asset)
JOIN public."CryptoNetwork" network ON network."id"=known.id
ON CONFLICT ("networkId","assetCode") DO UPDATE SET "isDefault"=true;

-- The next worker tick reloads the catalog instead of waiting for the daily interval.
UPDATE public."CryptoNetwork" SET "syncedAt"=NULL WHERE "syncedAt" IS NOT NULL;
