import { isCryptoAsset } from "@zaimu/finance/money";
import { HttpException } from "~/shared/errors";
import { appendGlobalCacheInvalidation } from "~/shared/infra/cache/global-invalidation";
import { queryRaw, withRawTransaction } from "~/shared/infra/sql";
import {
	hasQuoteReferenceCycle,
	overrideKey,
	type QuoteReferenceGraph,
	type ReferenceNode,
} from "../domain/quote-reference-graph";
import type { CryptoNetworkAssetQuoteBody, CryptoNetworkAssetQuoteReturn } from "../infra/dto/crypto-asset";

const columns = `quote."assetCode",quote."networkId",network."name" AS "networkName",quote."baseAssetCode",trim_scale(quote."baseAssetUnits")::text AS "baseAssetUnits",quote."baseNetworkId",quote."pegCurrency"`;

/** Serializes reference edits so two writes cannot build a cycle together. */
export const lockCryptoAssetReferences = () =>
	queryRaw(`SELECT pg_advisory_xact_lock(hashtext('crypto-asset-alias'))`);

export function listCryptoNetworkAssetQuotes(codeInput: string) {
	return queryRaw<CryptoNetworkAssetQuoteReturn>(
		`SELECT ${columns} FROM "CryptoNetworkAssetQuote" quote JOIN "CryptoNetwork" network ON network."id"=quote."networkId" WHERE quote."assetCode"=$1 ORDER BY network."normalizedName",network."id"`,
		[codeInput.trim().toUpperCase()],
	);
}

async function quoteReferenceGraph(): Promise<QuoteReferenceGraph> {
	const [assets, overrides, bridged, networks] = await Promise.all([
		queryRaw<{ baseAssetCode: string | null; code: string }>(
			`SELECT "code","baseAssetCode" FROM "Asset" WHERE "kind"='CRYPTO'`,
		),
		queryRaw<{
			assetCode: string;
			baseAssetCode: string | null;
			baseNetworkId: string | null;
			networkId: string;
		}>(`SELECT "networkId","assetCode","baseAssetCode","baseNetworkId" FROM "CryptoNetworkAssetQuote"`),
		queryRaw<{ assetCode: string; networkId: string }>(
			`SELECT "networkId","assetCode" FROM "CryptoNetworkAsset" WHERE "quoteCoinId" IS NOT NULL`,
		),
		queryRaw<{ id: string }>(`SELECT "id" FROM "CryptoNetwork" WHERE "status"<>'MERGED'`),
	]);
	return {
		assets: new Map(assets.map(asset => [asset.code, { baseAssetCode: asset.baseAssetCode }])),
		bridged: new Set(bridged.map(row => overrideKey(row.networkId, row.assetCode))),
		networkIds: networks.map(network => network.id),
		overrides: new Map(
			overrides.map(row => [
				overrideKey(row.networkId, row.assetCode),
				{ baseAssetCode: row.baseAssetCode, baseNetworkId: row.baseNetworkId },
			]),
		),
	};
}

/**
 * Rejects a reference that would make a chain return to its own origin. An asset-level reference applies on every
 * network, so it is checked in each one; an override only changes its own network node.
 */
export async function assertAssetReferenceAllowed(assetCode: string, baseAssetCode: string | null) {
	const graph = await quoteReferenceGraph();
	const assets = new Map(graph.assets);
	assets.set(assetCode, { baseAssetCode });
	const nodes: ReferenceNode[] = [
		{ assetCode, networkId: null },
		...graph.networkIds.map(networkId => ({ assetCode, networkId })),
	];
	if (hasQuoteReferenceCycle({ ...graph, assets }, nodes))
		throw new HttpException("A referência de preço cria um ciclo", 400);
}

async function assertOverrideAllowed(
	assetCode: string,
	networkId: string,
	base: string | null,
	baseNetworkId: string | null,
) {
	const graph = await quoteReferenceGraph();
	const overrides = new Map(graph.overrides);
	overrides.set(overrideKey(networkId, assetCode), { baseAssetCode: base, baseNetworkId });
	if (hasQuoteReferenceCycle({ ...graph, overrides }, [{ assetCode, networkId }]))
		throw new HttpException("A referência de preço cria um ciclo", 400);
}

function resolveUnits(requested: string | null, hasBase: boolean) {
	const raw = requested?.trim();
	if (!raw) return null;
	if (!/^[0-9]{1,18}(\.[0-9]{1,18})?$/.test(raw) || !/[1-9]/.test(raw))
		throw new HttpException("Informe uma conversão maior que zero", 400);
	const units = raw.includes(".") ? raw.replace(/0+$/, "").replace(/\.$/, "") : raw;
	if (units === "1") return null;
	if (!hasBase) throw new HttpException("A conversão só vale para uma referência de preço", 400);
	return units;
}

function resolvePeg(requested: string | null, hasBase: boolean) {
	const peg = requested?.trim().toUpperCase();
	if (!peg) return null;
	if (hasBase)
		throw new HttpException(
			"Uma referência de preço usa a cotação da criptomoeda referenciada, sem paridade própria",
			400,
		);
	if (isCryptoAsset(peg)) throw new HttpException("A paridade deve ser com uma moeda fiduciária", 400);
	return peg;
}

export async function saveCryptoNetworkAssetQuote(
	codeInput: string,
	networkIdInput: string,
	body: CryptoNetworkAssetQuoteBody,
) {
	const assetCode = codeInput.trim().toUpperCase();
	const networkId = networkIdInput.trim();
	const asset = await withRawTransaction(async () => {
		await lockCryptoAssetReferences();
		const [storedAsset] = await queryRaw(`SELECT 1 FROM "Asset" WHERE "code"=$1 AND "kind"='CRYPTO'`, [
			assetCode,
		]);
		if (!storedAsset) throw new HttpException("Criptomoeda não encontrada", 404);
		const [network] = await queryRaw(`SELECT "status" FROM "CryptoNetwork" WHERE "id"=$1`, [networkId]);
		if (!network) throw new HttpException("Rede não encontrada", 400);
		if (network.status !== "APPROVED") throw new HttpException("Escolha uma rede aprovada", 400);
		const base = body.baseAssetCode?.trim().toUpperCase() || null;
		const baseNetworkId = body.baseNetworkId?.trim() || null;
		if (base) {
			const [storedBase] = await queryRaw(`SELECT 1 FROM "Asset" WHERE "code"=$1 AND "kind"='CRYPTO'`, [
				base,
			]);
			if (!storedBase) throw new HttpException("Criptomoeda de referência não encontrada", 400);
			if (baseNetworkId) {
				const [baseNetwork] = await queryRaw(`SELECT "status" FROM "CryptoNetwork" WHERE "id"=$1`, [
					baseNetworkId,
				]);
				if (!baseNetwork) throw new HttpException("Rede de referência não encontrada", 400);
				if (baseNetwork.status !== "APPROVED")
					throw new HttpException("Escolha uma rede aprovada como referência", 400);
			}
		} else if (baseNetworkId)
			throw new HttpException("A rede de referência só vale para uma referência de preço", 400);
		const units = resolveUnits(body.baseAssetUnits, Boolean(base));
		const peg = resolvePeg(body.pegCurrency, Boolean(base));
		await assertOverrideAllowed(assetCode, networkId, base, base === null ? null : baseNetworkId);
		const [saved] = await queryRaw<CryptoNetworkAssetQuoteReturn>(
			`WITH saved AS (
				INSERT INTO "CryptoNetworkAssetQuote" ("networkId","assetCode","baseAssetCode","baseNetworkId","baseAssetUnits","pegCurrency","updatedAt")
				VALUES ($1,$2,$3,$4,$5,$6,NOW())
				ON CONFLICT ("networkId","assetCode") DO UPDATE SET "baseAssetCode"=EXCLUDED."baseAssetCode","baseNetworkId"=EXCLUDED."baseNetworkId","baseAssetUnits"=EXCLUDED."baseAssetUnits","pegCurrency"=EXCLUDED."pegCurrency","updatedAt"=NOW()
				RETURNING "networkId","assetCode","baseAssetCode","baseAssetUnits","baseNetworkId","pegCurrency")
			 SELECT ${columns} FROM saved quote JOIN "CryptoNetwork" network ON network."id"=quote."networkId"`,
			[networkId, assetCode, base, base === null ? null : baseNetworkId, units, peg],
		);
		// A rule without reference or peg uses network manual quotes; other sources never read them.
		if (base || peg)
			await queryRaw(
				`DELETE FROM "CryptoNetworkAssetManualQuote" WHERE "networkId"=$1 AND "assetCode"=$2`,
				[networkId, assetCode],
			);
		await appendGlobalCacheInvalidation(`crypto-asset:${assetCode}`);
		return saved!;
	});
	return asset;
}

export async function deleteCryptoNetworkAssetQuote(codeInput: string, networkIdInput: string) {
	const assetCode = codeInput.trim().toUpperCase();
	const networkId = networkIdInput.trim();
	return withRawTransaction(async () => {
		await lockCryptoAssetReferences();
		const removed = await queryRaw(
			`DELETE FROM "CryptoNetworkAssetQuote" WHERE "networkId"=$1 AND "assetCode"=$2 RETURNING "networkId"`,
			[networkId, assetCode],
		);
		if (!removed.length) throw new HttpException("Regra de rede não encontrada", 404);
		await queryRaw(
			`DELETE FROM "CryptoNetworkAssetManualQuote" WHERE "networkId"=$1 AND "assetCode"=$2`,
			[networkId, assetCode],
		);
		await appendGlobalCacheInvalidation(`crypto-asset:${assetCode}`);
		return { assetCode, networkId };
	});
}
