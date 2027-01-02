import { HttpException } from "~/shared/errors";
import { queryRaw } from "~/shared/infra/sql";

export interface VisibleAsset extends Record<string, unknown> {
	code: string;
	decimals: number;
	kind: "CRYPTO" | "FIAT";
	status: string;
	userId: string | null;
}

/**
 * Approved assets are public; pending and rejected ones belong only to the author who suggested them.
 * Fiat assets are always approved.
 */
export async function visibleAsset(code: string, userId?: string) {
	const [asset] = await queryRaw<VisibleAsset>(
		`SELECT "code","decimals","kind","status","userId" FROM "Asset" WHERE "code"=$1`,
		[code],
	);
	if (!asset) return undefined;
	if (asset.status === "APPROVED") return asset;
	return userId && asset.userId === userId ? asset : undefined;
}

export async function assertVisibleAsset(code: string, userId?: string, message = "Ativo inválido") {
	const asset = await visibleAsset(code, userId);
	if (!asset) throw new HttpException(message, 400);
	return asset;
}
