import { t } from "elysia";
import { HistoricalYieldCustomSettings } from "../../application/recalculate-historical-account-yields";

const Id = t.String({ maxLength: 36, minLength: 1 });
const DateDTO = t.String({ format: "date" });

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

export const AccountProfilesReturn = t.Object({
	history: t.Array(t.Object({ effectiveDate: t.String(), profileId: t.String() })),
	profiles: t.Array(
		t.Object({
			id: t.String(),
			isDefault: t.Boolean(),
			kind: t.Union([t.Literal("DEFAULT"), t.Literal("INSTITUTION"), t.Literal("PERSONAL")]),
			name: t.String(),
		}),
	),
});

export const ProfilePeriodsBody = t.Object({
	periods: t.Array(
		t.Object({
			endDate: t.Optional(t.Nullable(DateDTO)),
			profileId: Id,
			startDate: DateDTO,
		}),
		{ maxItems: 100 },
	),
});
