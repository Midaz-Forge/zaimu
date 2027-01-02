import { t } from "elysia";
import { CreateCryptoAssetBody } from "~/modules/crypto-assets/infra/dto/crypto-asset";

const id = t.String({ maxLength: 36, minLength: 1 });

export const AddChainAddressesDTO = t.Object({
	address: t.String({ maxLength: 120, minLength: 1 }),
	financialAccountId: id,
	/** The same address may serve several networks (every EVM one, for example). */
	networkIds: t.Array(id, { maxItems: 30, minItems: 1 }),
});
export const RequestChainSyncDTO = t.Object({ financialAccountId: t.Optional(id) });
export const DecideChainTokenDTO = t.Object({
	/** Null or absent ignores the token, unless newAsset creates and uses a new one. */
	assetCode: t.Optional(t.Nullable(t.String({ pattern: "^[A-Za-z0-9]{2,12}$" }))),
	/** Null is the network's native coin. */
	contract: t.Nullable(t.String({ maxLength: 200, minLength: 1 })),
	networkId: id,
	/** New crypto asset to suggest (or create, for admins) and settle this token in one action. */
	newAsset: t.Optional(CreateCryptoAssetBody),
});
export const ResolveChainDuplicateDTO = t.Object({
	action: t.Union([t.Literal("LINK"), t.Literal("POST")]),
});

export const ChainSyncReturn = t.Object({
	addresses: t.Array(
		t.Object({
			address: t.String(),
			error: t.Nullable(t.String()),
			financialAccountId: t.String(),
			id: t.String(),
			lastSyncedAt: t.Nullable(t.String()),
			networkId: t.String(),
			status: t.Union([
				t.Literal("IDLE"),
				t.Literal("QUEUED"),
				t.Literal("RUNNING"),
				t.Literal("FAILED"),
				t.Literal("UNSUPPORTED"),
			]),
			/** False when no configured source reads this network: the address is kept, nothing is imported. */
			supported: t.Boolean(),
		}),
	),
	duplicates: t.Array(
		t.Object({
			amount: t.String(),
			assetCode: t.String(),
			direction: t.Union([t.Literal("IN"), t.Literal("OUT")]),
			entryAmount: t.String(),
			entryDate: t.String(),
			entryDescription: t.Nullable(t.String()),
			financialAccountId: t.String(),
			hash: t.String(),
			id: t.String(),
			networkId: t.String(),
			occurredAt: t.String(),
		}),
	),
	tokens: t.Array(
		t.Object({
			contract: t.Nullable(t.String()),
			count: t.Integer(),
			/** Contract decimals reported by the explorer, when the source provides them. */
			decimals: t.Nullable(t.Integer()),
			financialAccountIds: t.Array(t.String()),
			ignored: t.Boolean(),
			lastAt: t.String(),
			name: t.String(),
			networkId: t.String(),
			symbol: t.String(),
		}),
	),
});
export const ChainSyncSuccessReturn = t.Object({ success: t.Boolean() });
export const ChainSyncQueuedReturn = t.Object({ queued: t.Integer() });
