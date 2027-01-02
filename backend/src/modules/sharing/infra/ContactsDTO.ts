import { t } from "elysia";

export const InviteContactDTO = t.Object({ email: t.String({ format: "email", maxLength: 254 }) });
export type InviteContactDTO = typeof InviteContactDTO.static;

export const UpdateContactDTO = t.Object({
	name: t.Nullable(t.String({ maxLength: 100 })),
});
export type UpdateContactDTO = typeof UpdateContactDTO.static;

export const ContactDebtConnection = t.Nullable(
	t.Object({
		direction: t.Union([t.Literal("RECEIVED"), t.Literal("SENT")]),
		id: t.String(),
		status: t.Union([t.Literal("ACCEPTED"), t.Literal("PENDING")]),
	}),
);

export const ContactReturn = t.Object({
	/** The person's account name, unaffected by the nickname the user gave them. */
	accountName: t.String(),
	createdAt: t.String(),
	/** The shared-debt connection attached to this contact, when active. */
	debtConnection: ContactDebtConnection,
	direction: t.Union([t.Literal("RECEIVED"), t.Literal("SENT")]),
	email: t.String(),
	id: t.String(),
	image: t.Nullable(t.String()),
	name: t.String(),
	/** The other person's user id, which transfers refer to. */
	personId: t.String(),
	status: t.Union([t.Literal("ACCEPTED"), t.Literal("PENDING")]),
});
export type ContactReturn = typeof ContactReturn.static;
