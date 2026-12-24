import { t } from "elysia";

const Id = t.String({ maxLength: 36, minLength: 1 });
export const CashbackAmountDTO = t.String({ pattern: "^\\d{1,20}(\\.\\d{1,18})?$" });

export const CashbackProgramDTO = t.Object({
	accountId: Id,
	assetCode: t.Optional(t.Nullable(t.String({ pattern: "^[A-Z0-9]{2,12}$" }))),
	/** Days until it is expected; null credits it with the purchase. */
	estimatedDays: t.Nullable(t.Integer({ maximum: 730, minimum: 1 })),
	name: t.Optional(t.Nullable(t.String({ maxLength: 100 }))),
	networkId: t.Optional(t.Nullable(Id)),
	rate: t.Number({ exclusiveMinimum: 0, maximum: 100 }),
});
export const CashbackProgramsDTO = t.Array(CashbackProgramDTO, { maxItems: 5 });

export const AddCashbackBody = t.Object({
	...CashbackProgramDTO.properties,
	creditPurchaseId: t.Optional(Id),
	transactionId: t.Optional(Id),
});

export const ConfirmCashbackBody = t.Object({
	/** What was actually received; the expected amount when absent. */
	amount: t.Optional(CashbackAmountDTO),
	date: t.Optional(t.String({ format: "date" })),
	/** Links a deposit already recorded instead of creating one. */
	transactionId: t.Optional(Id),
});

export const CashbackRewardReturn = t.Object({
	assetCode: t.String(),
	creditPurchaseId: t.Nullable(t.String()),
	creditTransactionId: t.Nullable(t.String()),
	destinationAccountId: t.String(),
	estimatedDate: t.Nullable(t.String()),
	/** Null while the asset has no quote for the purchase date. */
	expectedAmount: t.Nullable(t.String()),
	id: t.String(),
	name: t.String(),
	purchaseDate: t.String(),
	purchaseDescription: t.Nullable(t.String()),
	rate: t.Number(),
	/** What the confirmed credit holds after refunds; null for drafts. */
	receivedAmount: t.Nullable(t.String()),
	sourceAmount: t.String(),
	sourceCurrency: t.String(),
	status: t.Union([t.Literal("PENDING"), t.Literal("CONFIRMED"), t.Literal("CANCELLED")]),
	storeName: t.Nullable(t.String()),
	transactionId: t.Nullable(t.String()),
});
