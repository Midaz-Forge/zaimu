import { t } from "elysia";

/** One approved review that changed an entity after the version a pending proposal was based on. */
export const ProposalChangeReturn = t.Object({
	after: t.Record(t.String(), t.Unknown()),
	before: t.Record(t.String(), t.Unknown()),
	kind: t.String(),
	proposal: t.Record(t.String(), t.Unknown()),
	reviewedAt: t.Union([t.Date(), t.String()]),
});
