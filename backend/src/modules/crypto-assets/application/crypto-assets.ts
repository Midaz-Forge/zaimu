import { cryptoAsset } from "@zaimu/finance/crypto-assets";
import { isCryptoAsset, registerAssetDecimals } from "@zaimu/finance/money";
import { ensureAccountAssetCatalog } from "~/modules/accounts/application/account-assets";
import { isAdminRole } from "~/modules/auth/roles";
import { HttpException } from "~/shared/errors";
import { appendGlobalCacheInvalidation } from "~/shared/infra/cache/global-invalidation";
import { executeRaw, queryRaw, withRawTransaction } from "~/shared/infra/sql";
import type {
	CreateCryptoAssetBody,
	CryptoAssetReturn,
	UpdateCryptoAssetBody,
} from "../infra/dto/crypto-asset";

const columns = `"code","name","decimals","baseAssetCode",trim_scale("baseAssetUnits")::text AS "baseAssetUnits","pegCurrency","quoteProvider" IS NOT NULL AS "marketQuote"`;

const MAX_PENDING_SUGGESTIONS_PER_USER = 20;

interface StoredCryptoAsset extends CryptoAssetReturn, Record<string, unknown> {
	status: string;
	userId: string | null;
}

/**
 * Stored crypto assets visible to the viewer: approved ones plus the viewer's own suggestions.
 * Clients already bundle the static catalog (@zaimu/finance/crypto-assets).
 * Codes outside that catalog have no built-in precision, so every read also teaches it to this process.
 */
export async function listCryptoAssets(viewerId?: string) {
	const assets = viewerId
		? await queryRaw<CryptoAssetReturn>(
				`SELECT ${columns} FROM "Asset" WHERE "kind"='CRYPTO' AND ("status"='APPROVED' OR "userId"=$1) ORDER BY "code"`,
				[viewerId],
			)
		: await queryRaw<CryptoAssetReturn>(
				`SELECT ${columns} FROM "Asset" WHERE "kind"='CRYPTO' AND "status"='APPROVED' ORDER BY "code"`,
			);
	for (const asset of assets) registerAssetDecimals(asset.code, asset.decimals);
	return assets;
}

/** Reference checks read other rows: serializing writes keeps two edits from building a reference chain together. */
const lockReferences = () => queryRaw(`SELECT pg_advisory_xact_lock(hashtext('crypto-asset-alias'))`);

async function findCryptoAsset(code: string) {
	if (cryptoAsset(code)) await ensureAccountAssetCatalog(code);
	const [asset] = await queryRaw<StoredCryptoAsset>(
		`SELECT ${columns},"status","userId" FROM "Asset" WHERE "code"=$1 AND "kind"='CRYPTO'`,
		[code],
	);
	return asset;
}

/** Reference targets must be visible to whoever is creating or editing the asset. */
async function visibleStoredCryptoAsset(code: string, viewerId?: string) {
	const asset = await findCryptoAsset(code);
	if (!asset) return undefined;
	if (asset.status === "APPROVED") return asset;
	return viewerId && asset.userId === viewerId ? asset : undefined;
}

function assetName(value: string) {
	const name = value.trim();
	if (!name || name.length > 100) throw new HttpException("Informe o nome da criptomoeda", 400);
	return name;
}

/** References are one level deep, so a price reference always resolves to a quotable asset in one step. */
async function resolveBase(code: string, requested: string | null, viewerId?: string) {
	const base = requested?.trim().toUpperCase();
	if (!base) return null;
	if (base === code) throw new HttpException("Uma criptomoeda não pode ser referência dela mesma", 400);
	const asset = await visibleStoredCryptoAsset(base, viewerId);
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
	if (!/^[A-Z]{3}$/.test(peg)) throw new HttpException("Moeda de paridade inválida", 400);
	return peg;
}

function parseCode(value: string) {
	const code = value.trim().toUpperCase();
	if (!/^[A-Z0-9]{2,12}$/.test(code)) throw new HttpException("Símbolo inválido", 400);
	if (!isCryptoAsset(code)) throw new HttpException("Este símbolo pertence a uma moeda fiduciária", 400);
	return code;
}

export async function createCryptoAsset(body: CreateCryptoAssetBody) {
	const code = parseCode(body.code);
	const name = assetName(body.name);
	const asset = await withRawTransaction(async () => {
		await lockReferences();
		if (await findCryptoAsset(code)) throw new HttpException("Criptomoeda já cadastrada", 409);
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

async function assertPendingSuggestionLimit(userId: string) {
	const [row] = await queryRaw<{ total: number }>(
		`SELECT COUNT(*)::int AS total FROM "CryptoAssetProposal" WHERE "authorId"=$1 AND "status"='PENDING'`,
		[userId],
	);
	if ((row?.total ?? 0) >= MAX_PENDING_SUGGESTIONS_PER_USER)
		throw new HttpException("Aguarde a revisão das sugestões pendentes antes de enviar novas", 429);
}

/** A rejected suggestion nobody recorded yet can be proposed again with the correct definition. */
async function assetHasRecords(code: string) {
	const [used] = await queryRaw(
		`SELECT 1 WHERE EXISTS (SELECT 1 FROM "CryptoTokenDecision" WHERE "assetCode"=$1)
		 OR EXISTS (SELECT 1 FROM "CryptoAccountHolding" WHERE "assetCode"=$1)
		 OR EXISTS (SELECT 1 FROM "FinancialAccountAsset" WHERE "assetCode"=$1)
		 OR EXISTS (SELECT 1 FROM "RewardsAccount" WHERE "assetCode"=$1)
		 OR EXISTS (SELECT 1 FROM "AssetQuoteSnapshot" WHERE "assetCode"=$1)
		 OR EXISTS (SELECT 1 FROM "Transaction" WHERE "currency"=$1 OR "bookingCurrency"=$1 OR "destinationCurrency"=$1) LIMIT 1`,
		[code],
	);
	return Boolean(used);
}

/**
 * Creates a crypto asset from a token review. Regular users suggest it as PENDING: the asset is visible only
 * to its author and admins review it; administrators create it approved directly.
 */
export async function createCryptoAssetSuggestion(userId: string, body: CreateCryptoAssetBody) {
	const code = parseCode(body.code);
	const name = assetName(body.name);
	const asset = await withRawTransaction(async () => {
		await lockReferences();
		const [author] = await queryRaw<{ role: string }>(`SELECT "role" FROM "user" WHERE "id"=$1`, [
			userId,
		]);
		const autoApprove = isAdminRole(author?.role);
		if (!autoApprove) await assertPendingSuggestionLimit(userId);
		const existing = await findCryptoAsset(code);
		if (existing) {
			const reusable =
				!autoApprove && existing.status === "REJECTED_PRIVATE" && !(await assetHasRecords(code));
			if (!reusable) {
				throw new HttpException(
					existing.status === "PENDING"
						? "Símbolo já cadastrado, aguardando revisão"
						: "Criptomoeda já cadastrada",
					409,
				);
			}
		}
		const base = await resolveBase(code, body.baseAssetCode, userId);
		const units = resolveUnits(body.baseAssetUnits, base);
		const peg = resolvePeg(body.pegCurrency, base, false);
		const status = autoApprove ? "APPROVED" : "PENDING";
		const ownerId = autoApprove ? null : userId;
		const created = existing
			? (
					await queryRaw<CryptoAssetReturn>(
						`UPDATE "Asset" SET "name"=$2,"decimals"=$3,"baseAssetCode"=$4,"baseAssetUnits"=$5,"pegCurrency"=$6,"quoteProvider"=NULL,"status"=$7,"userId"=$8,"updatedAt"=NOW() WHERE "code"=$1 RETURNING ${columns}`,
						[code, name, body.decimals, base, units, peg, status, ownerId],
					)
				)[0]
			: (
					await queryRaw<CryptoAssetReturn>(
						`INSERT INTO "Asset" ("code","kind","name","decimals","baseAssetCode","baseAssetUnits","pegCurrency","status","userId") VALUES ($1,'CRYPTO',$2,$3,$4,$5,$6,$7,$8) RETURNING ${columns}`,
						[code, name, body.decimals, base, units, peg, status, ownerId],
					)
				)[0];
		if (!created) throw new HttpException("Símbolo já cadastrado", 409);
		if (!autoApprove) {
			const proposalId = crypto.randomUUID();
			await executeRaw(
				`INSERT INTO "CryptoAssetProposal" ("id","assetCode","authorId","status","updatedAt") VALUES ($1,$2,$3,'PENDING',NOW())`,
				[proposalId, code, userId],
			);
			const admins = await queryRaw<{ id: string }>(
				`SELECT "id" FROM "user" WHERE "role" IN ('ADMIN','OWNER') AND "id"<>$1`,
				[userId],
			);
			for (const admin of admins)
				await executeRaw(
					`INSERT INTO "AppNotification" ("id","userId","type","payload") VALUES ($1,$2,'CRYPTO_ASSET_REVIEW',$3)`,
					[crypto.randomUUID(), admin.id, JSON.stringify({ assetCode: code, proposalId })],
				);
		}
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
		const current = await findCryptoAsset(code);
		if (current?.status !== "APPROVED") throw new HttpException("Criptomoeda não encontrada", 404);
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
