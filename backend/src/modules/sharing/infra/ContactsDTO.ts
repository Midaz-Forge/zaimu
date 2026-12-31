import { t } from "elysia";

export const InviteContactDTO = t.Object({ email: t.String({ format: "email", maxLength: 254 }) });
export type InviteContactDTO = typeof InviteContactDTO.static;

export const ContactReturn = t.Object({
	createdAt: t.String(),
	direction: t.Union([t.Literal("RECEIVED"), t.Literal("SENT")]),
	email: t.String(),
	/** Both people accepted sharing a debt ledger. */
	hasLinkedDebts: t.Boolean(),
	id: t.String(),
	image: t.Nullable(t.String()),
	name: t.String(),
	/** The other person's user id, which transfers refer to. */
	personId: t.String(),
	status: t.Union([t.Literal("ACCEPTED"), t.Literal("PENDING")]),
});
export type ContactReturn = typeof ContactReturn.static;
