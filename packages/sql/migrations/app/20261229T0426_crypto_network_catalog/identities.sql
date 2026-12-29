-- Links the seeded networks to their public identities, so the catalog sync updates them instead of duplicating them.
-- Litecoin, Dogecoin and Bitcoin Cash are not token platforms: CoinGecko does not list them as networks.
UPDATE public."CryptoNetwork" network SET "coingeckoId"=known.coingecko,"chainId"=known.chain
FROM (VALUES
 ('crypto-network-bitcoin','ordinals',NULL),
 ('crypto-network-ethereum','ethereum','1'),
 ('crypto-network-solana','solana',NULL),
 ('crypto-network-polygon','polygon-pos','137'),
 ('crypto-network-bnb-chain','binance-smart-chain','56'),
 ('crypto-network-arbitrum','arbitrum-one','42161'),
 ('crypto-network-optimism','optimistic-ethereum','10'),
 ('crypto-network-base','base','8453'),
 ('crypto-network-avalanche','avalanche','43114'),
 ('crypto-network-tron','tron',NULL),
 ('crypto-network-xrp-ledger','xrp',NULL),
 ('crypto-network-cardano','cardano',NULL),
 ('crypto-network-polkadot','polkadot',NULL),
 ('crypto-network-stellar','stellar',NULL),
 ('crypto-network-cosmos','cosmos',NULL),
 ('crypto-network-near','near-protocol',NULL),
 ('crypto-network-ton','the-open-network',NULL),
 ('crypto-network-sui','sui',NULL),
 ('crypto-network-aptos','aptos',NULL)
) known(id,coingecko,chain)
WHERE network."id"=known.id;

-- Networks outside both sources keep these rows: the sync only rewrites networks it finds.
INSERT INTO public."CryptoNetworkAsset" ("networkId","assetCode","native")
SELECT network."id",known.asset,true
FROM (VALUES
 ('crypto-network-litecoin','LTC'),
 ('crypto-network-dogecoin','DOGE'),
 ('crypto-network-bitcoin-cash','BCH')
) known(id,asset)
JOIN public."CryptoNetwork" network ON network."id"=known.id
ON CONFLICT DO NOTHING;
