import { t } from "elysia";

export const RewardsProgramTypeDTO = t.Union([
	t.Literal("AIRLINE"),
	t.Literal("GIFT_CARD"),
	t.Literal("OTHER"),
	t.Literal("PRODUCT"),
	t.Literal("SERVICE"),
	t.Literal("STORE"),
]);

export const RewardsProgramReturn = t.Object({
	id: t.String(),
	name: t.String(),
	status: t.Union([t.Literal("APPROVED"), t.Literal("REJECTED"), t.Literal("SUGGESTED")]),
	type: RewardsProgramTypeDTO,
	userId: t.Nullable(t.String()),
});
export type RewardsProgramReturn = typeof RewardsProgramReturn.static;

export const RewardsProgramBody = t.Object({
	name: t.String({ maxLength: 100, minLength: 1 }),
	type: RewardsProgramTypeDTO,
});
