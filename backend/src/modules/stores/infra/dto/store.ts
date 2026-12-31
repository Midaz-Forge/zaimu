import { t } from "elysia";
import { TagList } from "~/modules/tags/infra/elysia/TagsDTO";

export const StoreId = t.String({ maxLength: 36, minLength: 1 });
export const StoreNameBody = t.Object({ name: t.String({ maxLength: 200, minLength: 1 }) });
const PatternPosition = t.Union([
	t.Literal("STARTS"),
	t.Literal("ENDS"),
	t.Literal("CONTAINS"),
	t.Literal("EXACT"),
]);
export const StoreEditBody = t.Object({
	kind: t.Union([t.Literal("UPDATE"), t.Literal("MERGE"), t.Literal("TAGS"), t.Literal("PATTERN")]),
	name: t.Optional(t.String({ maxLength: 200 })),
	pattern: t.Optional(t.String({ maxLength: 200 })),
	position: t.Optional(PatternPosition),
	tags: t.Optional(TagList),
	targetId: t.Optional(StoreId),
});
export const StoreReviewBody = t.Object({
	action: t.Union([t.Literal("APPROVE"), t.Literal("REJECT")]),
	confirmedVersion: t.Optional(t.Integer({ minimum: 1 })),
	reason: t.Optional(t.String({ maxLength: 2000 })),
});

export const StoreItemReturn = t.Object({ id: t.String(), name: t.String(), tags: t.Array(t.String()) });
export const StoreProposalMutationReturn = t.Object({ id: t.String(), status: t.String() });
export const StoreReviewProposalReturn = t.Object({
	authorId: t.String(),
	authorName: t.Nullable(t.String()),
	baseVersion: t.Integer(),
	createdAt: t.Union([t.Date(), t.String()]),
	currentTags: t.Array(t.String()),
	id: t.String(),
	kind: t.String(),
	name: t.String(),
	payload: t.Object({
		name: t.Optional(t.String()),
		pattern: t.Optional(t.String()),
		position: t.Optional(PatternPosition),
		previousName: t.Optional(t.String()),
		previousTags: t.Optional(t.Array(t.String())),
		tags: t.Optional(t.Array(t.String())),
		targetId: t.Optional(t.String()),
	}),
	reason: t.Nullable(t.String()),
	reviewedAt: t.Nullable(t.Union([t.Date(), t.String()])),
	status: t.String(),
	storeId: t.String(),
	targetName: t.Nullable(t.String()),
	version: t.Integer(),
});
export const StorePatternsReturn = t.Array(
	t.Object({
		/** Fragment of the bank description, lower-cased. */
		pattern: t.String(),
		position: PatternPosition,
		storeName: t.String(),
		/** Built into the application: it cannot be removed. */
		system: t.Boolean(),
	}),
);
