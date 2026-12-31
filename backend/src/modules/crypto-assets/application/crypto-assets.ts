import { cryptoAsset } from "@zaimu/finance/crypto-assets";
import { isCryptoAsset, registerAssetDecimals } from "@zaimu/finance/money";
import { ensureAccountAssetCatalog } from "~/modules/accounts/application/account-assets";
import { HttpException } from "~/shared/errors";
import { appendGlobalCacheInvalidation } from "~/shared/infra/cache/global-invalidation";
import { queryRaw, withRawTransaction } from "~/shared/infra/sql";
import type {
	CreateCryptoAssetBody,
	CryptoAssetReturn,
	UpdateCryptoAssetBody,
} from "../infra/dto/crypto-asset";

const columns = `"code","name","decimals","baseAssetCode",trim_scale("baseAssetUnits")::text AS "baseAssetUnits","pegCurrency","quoteProvider" IS NOT NULL AS "marketQuote"`;

/**
 * Stored crypto assets only: clients already bundle the static catalog (@zaimu/finance/crypto-assets).
 * Codes outside that catalog have no built-in precision, so every read also teaches it to this process.
 */
export async function listCryptoAssets() {
	const assets = await queryRaw<CryptoAssetReturn>(
		`SELECT ${columns} FROM "Asset" WHERE "kind"='CRYPTO' ORDER BY "code"`,
	);
	for (const asset of assets) registerAssetDecimals(asset.code, asset.decimals);
	return assets;
}

/** Reference checks read other rows: serializing writes keeps two edits from building a reference chain together. */
const lockReferences = () => queryRaw(`SELECT pg_advisory_xact_lock(hashtext('crypto-asset-alias'))`);

async function storedCryptoAsset(code: string) {
	if (cryptoAsset(code)) await ensureAccountAssetCatalog(code);
	const [asset] = await queryRaw<CryptoAssetReturn>(
		`SELECT ${columns} FROM "Asset" WHERE "code"=$1 AND "kind"='CRYPTO'`,
		[code],
	);
	return asset;
}

function assetName(value: string) {
	const name = value.trim();
	if (!name) throw new HttpException("Informe o nome da criptomoeda", 400);
	return name;
}

/** References are one level deep, so a price reference always resolves to a quotable asset in one step. */
async function resolveBase(code: string, requested: string | null) {
	const base = requested?.trim().toUpperCase();
	if (!base) return null;
	if (base === code) throw new HttpException("Uma criptomoeda não pode ser referência dela mesma", 400);
	const asset = await storedCryptoAsset(base);
	if (!asset) throw new HttpException("Criptomoeda de referência não encontrada", 400);
	if (asset.baseAssetCode) throw new HttpException("A criptomoeda de referência já referencia outra", 400);
	const [dependent] = await queryRaw(`SELECT 1 FROM "Asset" WHERE "baseAssetCode"=$1 LIMIT 1`, [code]);
	if (dependent)
		throw new HttpException("Esta criptomoeda é referência de outras e não pode referenciar outra", 400);
	return base;
}

/** Conversion to another crypto asset only exists for a price reference; null means the same quote as the base. */
function resolveUnits(requested: string | null, base: string | null) {
	const raw = requested?.trim();
	if (!raw) return null;
	if (!/^[0-9]{1,18}(\.[0-9]{1,18})?$/.test(raw) || !/[1-9]/.test(raw))
		throw new HttpException("Informe uma conversão maior que zero", 400);
	const units = raw.includes(".") ? raw.replace(/0+$/, "").replace(/\.$/, "") : raw;
	if (units === "1") return null;
	if (!base) throw new HttpException("A conversão só vale para uma referência de preço", 400);
	return units;
}

function resolvePeg(requested: string | null, base: string | null, marketQuote: boolean) {
	const peg = requested?.trim().toUpperCase();
	if (!peg) return null;
	if (base)
		throw new HttpException(
			"Uma referência de preço usa a cotação da criptomoeda referenciada, sem paridade própria",
			400,
		);
	if (marketQuote) throw new HttpException("Esta criptomoeda já tem cotação de mercado", 400);
	if (isCryptoAsset(peg)) throw new HttpException("A paridade deve ser com uma moeda fiduciária", 400);
	return peg;
}

export async function createCryptoAsset(body: CreateCryptoAssetBody) {
	const code = body.code.trim().toUpperCase();
	const name = assetName(body.name);
	if (!isCryptoAsset(code)) throw new HttpException("Este símbolo pertence a uma moeda fiduciária", 400);
	const asset = await withRawTransaction(async () => {
		await lockReferences();
		if (await storedCryptoAsset(code)) throw new HttpException("Criptomoeda já cadastrada", 409);
		const base = await resolveBase(code, body.baseAssetCode);
		const units = resolveUnits(body.baseAssetUnits, base);
		const peg = resolvePeg(body.pegCurrency, base, false);
		const [created] = await queryRaw<CryptoAssetReturn>(
			`INSERT INTO "Asset" ("code","kind","name","decimals","baseAssetCode","baseAssetUnits","pegCurrency") VALUES ($1,'CRYPTO',$2,$3,$4,$5,$6) ON CONFLICT ("code") DO NOTHING RETURNING ${columns}`,
			[code, name, body.decimals, base, units, peg],
		);
		if (!created) throw new HttpException("Símbolo já cadastrado", 409);
		return created;
	});
	registerAssetDecimals(asset.code, asset.decimals);
	return asset;
}

/**
 * The code identifies recorded amounts, so another symbol is a new asset, never a rename. Decimals only grow: a
 * smaller precision could not represent amounts already recorded.
 */
export async function updateCryptoAsset(codeInput: string, body: UpdateCryptoAssetBody) {
	const code = codeInput.trim().toUpperCase();
	const name = assetName(body.name);
	const asset = await withRawTransaction(async () => {
		await lockReferences();
		const current = await storedCryptoAsset(code);
		if (!current) throw new HttpException("Criptomoeda não encontrada", 404);
		const base = await resolveBase(code, body.baseAssetCode);
		if (body.decimals < current.decimals)
			throw new HttpException(`As casas decimais só podem aumentar (atual: ${current.decimals})`, 400);
		const units = resolveUnits(body.baseAssetUnits, base);
		const peg = resolvePeg(body.pegCurrency, base, current.marketQuote);
		const [updated] = await queryRaw<CryptoAssetReturn>(
			`UPDATE "Asset" SET "name"=$2,"baseAssetCode"=$3,"baseAssetUnits"=$4,"pegCurrency"=$5,"decimals"=$6,"updatedAt"=NOW() WHERE "code"=$1 RETURNING ${columns}`,
			[code, name, base, units, peg, body.decimals],
		);
		// Another quote source, conversion or precision: cached values of every holder are stale.
		if (
			base !== current.baseAssetCode ||
			units !== current.baseAssetUnits ||
			peg !== current.pegCurrency ||
			body.decimals !== current.decimals
		)
			await appendGlobalCacheInvalidation(`crypto-asset:${code}`);
		return updated!;
	});
	registerAssetDecimals(asset.code, asset.decimals);
	return asset;
}
