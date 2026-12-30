import { t } from "elysia";

const Id = t.String({ maxLength: 36, minLength: 1 });
const MergeResolution = t.Union([t.Literal("SOURCE"), t.Literal("TARGET")]);

export const InstitutionMergeConflictDTO = t.Object({
	key: t.String(),
	kind: t.Union([t.Literal("RULE"), t.Literal("POLICY")]),
	source: t.Unknown(),
	target: t.Unknown(),
});
export type InstitutionMergeConflictDTO = typeof InstitutionMergeConflictDTO.static;

export const InstitutionMergePreviewResult = t.Object({
	conflicts: t.Array(InstitutionMergeConflictDTO),
});
export type InstitutionMergePreviewResult = typeof InstitutionMergePreviewResult.static;

export const InstitutionMergeBody = t.Object({
	asAlias: t.Optional(t.Boolean()),
	resolutions: t.Optional(t.Record(t.String(), MergeResolution)),
	targetId: Id,
});
export type InstitutionMergeBody = typeof InstitutionMergeBody.static;

export const InstitutionMergeResult = t.Object({
	accounts: t.Integer(),
	institutionId: t.String(),
	sourceId: t.String(),
	status: t.String(),
});
export type InstitutionMergeResult = typeof InstitutionMergeResult.static;
