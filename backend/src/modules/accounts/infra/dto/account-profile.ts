import { t } from "elysia";
import { HistoricalYieldCustomSettings } from "../../application/recalculate-historical-account-yields";

const Id = t.String({ maxLength: 36, minLength: 1 });
const DateDTO = t.String({ format: "date" });
const DateTimeDTO = t.Union([t.Date(), t.String()]);

export const YieldProfileInput = t.Object({
	institutionId: t.Optional(t.Nullable(Id)),
	name: t.String({ maxLength: 100, minLength: 1, pattern: "\\S" }),
	yieldFixedRate: HistoricalYieldCustomSettings.properties.yieldFixedRate,
	yieldPeriod: HistoricalYieldCustomSettings.properties.yieldPeriod,
	yieldReferencePercentage: HistoricalYieldCustomSettings.properties.yieldReferencePercentage,
	yieldReferenceType: HistoricalYieldCustomSettings.properties.yieldReferenceType,
	yieldTaxIds: HistoricalYieldCustomSettings.properties.yieldTaxIds,
	yieldTaxModes: HistoricalYieldCustomSettings.properties.yieldTaxModes,
	yieldTaxRate: HistoricalYieldCustomSettings.properties.yieldTaxRate,
});
export type YieldProfileInput = typeof YieldProfileInput.static;

export const YieldProfileReturn = t.Object({
	id: t.String(),
	institutionId: t.Nullable(t.String()),
	name: t.String(),
	version: t.Integer(),
	yieldFixedRate: t.Nullable(t.Number()),
	yieldPeriod: t.Nullable(t.Union([t.Literal("MONTHLY"), t.Literal("YEARLY")])),
	yieldReferencePercentage: t.Nullable(t.Number()),
	yieldReferenceType: t.Nullable(
		t.Union([t.Literal("CDI"), t.Literal("SELIC"), t.Literal("IPCA"), t.Literal("TR")]),
	),
	yieldTaxIds: t.Array(t.String()),
	yieldTaxModes: t.Nullable(
		t.Record(t.String(), t.Union([t.Literal("DAILY"), t.Literal("ON_REDEMPTION")])),
	),
	yieldTaxRate: t.Nullable(t.Number()),
});
export type YieldProfileReturn = typeof YieldProfileReturn.static;

export const YieldProfileProposalBody = t.Object({
	...YieldProfileInput.properties,
	kind: t.Union([t.Literal("CREATE"), t.Literal("UPDATE")]),
	yieldProfileId: t.Optional(t.Nullable(Id)),
});
export type YieldProfileProposalBody = typeof YieldProfileProposalBody.static;

export const YieldProfileProposalReturn = t.Object({
	createdAt: DateTimeDTO,
	id: t.String(),
	kind: t.String(),
	payload: YieldProfileInput,
	reason: t.Nullable(t.String()),
	reviewedAt: t.Nullable(DateTimeDTO),
	status: t.String(),
	yieldProfileId: t.Nullable(t.String()),
});
export type YieldProfileProposalReturn = typeof YieldProfileProposalReturn.static;

export const YieldProfileReviewProposalReturn = t.Object({
	...YieldProfileProposalReturn.properties,
	authorId: t.String(),
	authorName: t.Nullable(t.String()),
	baseVersion: t.Nullable(t.Integer()),
	current: t.Nullable(YieldProfileReturn),
});
export type YieldProfileReviewProposalReturn = typeof YieldProfileReviewProposalReturn.static;

export const AccountProfilesReturn = t.Object({
	history: t.Array(
		t.Object({
			/** Null means the change has been in force since the beginning of history. */
			effectiveDate: t.Nullable(t.String()),
			profileId: t.String(),
		}),
	),
	profiles: t.Array(
		t.Object({
			id: t.String(),
			isDefault: t.Boolean(),
			kind: t.Union([t.Literal("DEFAULT"), t.Literal("INSTITUTION"), t.Literal("YIELD")]),
			name: t.String(),
		}),
	),
});

export const ProfilePeriodsBody = t.Object({
	periods: t.Array(
		t.Object({
			endDate: t.Optional(t.Nullable(DateDTO)),
			profileId: Id,
			/** Omitted or null starts the period from the beginning of history. */
			startDate: t.Optional(t.Nullable(DateDTO)),
		}),
		{ maxItems: 100 },
	),
});
