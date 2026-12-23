import { t } from "elysia";

export const StoreId = t.String({ maxLength: 36, minLength: 1 });
export const StoreNameBody = t.Object({ name: t.String({ maxLength: 200, minLength: 1 }) });
export const StoreEditBody = t.Object({
	kind: t.Union([t.Literal("UPDATE"), t.Literal("MERGE")]),
	name: t.Optional(t.String({ maxLength: 200 })),
	targetId: t.Optional(StoreId),
});
export const StoreReviewBody = t.Object({
	action: t.Union([t.Literal("APPROVE"), t.Literal("REJECT")]),
	confirmedVersion: t.Optional(t.Integer({ minimum: 1 })),
	reason: t.Optional(t.String({ maxLength: 2000 })),
});

export const StoreItemReturn = t.Object({ id: t.String(), name: t.String() });
export const StoreProposalMutationReturn = t.Object({ id: t.String(), status: t.String() });
export const StoreReviewProposalReturn = t.Object({
	authorId: t.String(),
	authorName: t.Nullable(t.String()),
	baseVersion: t.Integer(),
	createdAt: t.Union([t.Date(), t.String()]),
	id: t.String(),
	kind: t.String(),
	name: t.String(),
	payload: t.Object({
		name: t.Optional(t.String()),
		previousName: t.Optional(t.String()),
		targetId: t.Optional(t.String()),
	}),
	reason: t.Nullable(t.String()),
	reviewedAt: t.Nullable(t.Union([t.Date(), t.String()])),
	status: t.String(),
	storeId: t.String(),
	targetName: t.Nullable(t.String()),
	version: t.Integer(),
});
