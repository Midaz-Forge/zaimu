import Elysia, { t } from "elysia";
import { requireUserId } from "~/modules/auth";
import { listAccountNicknames, setAccountNickname } from "../application/account-nicknames";
import {
	inviteContact,
	listContacts,
	removeContact,
	respondContact,
	updateContactAlias,
} from "../application/contacts";
import {
	createDataShare,
	listDataShares,
	removeDataShareRule,
	replaceDataShareRules,
	respondDataShare,
	revokeDataShare,
	setDataShareColor,
} from "../application/data-shares";
import { ContactReturn, InviteContactDTO, UpdateContactDTO } from "./ContactsDTO";
import {
	AccountNicknameDTO,
	AccountNicknameReturn,
	CreateDataShareDTO,
	DataShareColorDTO,
	DataShareReturn,
	DataShareRulesDTO,
} from "./DataSharesDTO";

const params = t.Object({ id: t.String({ maxLength: 36 }) });

export const DataSharesController = new Elysia({ prefix: "/shares" })
	.get("/", async ({ request }) => listDataShares(await requireUserId(request)), {
		detail: { operationId: "getShares", tags: ["Data sharing"] },
		response: t.Array(DataShareReturn),
	})
	.get("/contacts", async ({ request }) => listContacts(await requireUserId(request)), {
		detail: { operationId: "getSharesContacts", tags: ["Data sharing"] },
		response: t.Array(ContactReturn),
	})
	.post("/contacts", async ({ request, body }) => inviteContact(await requireUserId(request), body.email), {
		body: InviteContactDTO,
		detail: { operationId: "postSharesContacts", tags: ["Data sharing"] },
		response: ContactReturn,
	})
	.post(
		"/contacts/:id/accept",
		async ({ request, params }) => respondContact(await requireUserId(request), params.id, "ACCEPTED"),
		{
			detail: { operationId: "postSharesContactsByIdAccept", tags: ["Data sharing"] },
			params,
			response: ContactReturn,
		},
	)
	.post(
		"/contacts/:id/decline",
		async ({ request, params }) => respondContact(await requireUserId(request), params.id, "DECLINED"),
		{
			detail: { operationId: "postSharesContactsByIdDecline", tags: ["Data sharing"] },
			params,
			response: ContactReturn,
		},
	)
	.patch(
		"/contacts/:id",
		async ({ request, params, body }) =>
			updateContactAlias(await requireUserId(request), params.id, body.name),
		{
			body: UpdateContactDTO,
			detail: { operationId: "patchSharesContactsById", tags: ["Data sharing"] },
			params,
			response: ContactReturn,
		},
	)
	.delete(
		"/contacts/:id",
		async ({ request, params }) => removeContact(await requireUserId(request), params.id),
		{
			detail: { operationId: "deleteSharesContactsById", tags: ["Data sharing"] },
			params,
			response: ContactReturn,
		},
	)
	.get("/nicknames", async ({ request }) => listAccountNicknames(await requireUserId(request)), {
		detail: { operationId: "getSharesNicknames", tags: ["Data sharing"] },
		response: t.Array(AccountNicknameReturn),
	})
	.put(
		"/nicknames/:financialAccountId",
		async ({ request, params, body }) =>
			setAccountNickname(await requireUserId(request), params.financialAccountId, body.nickname),
		{
			body: AccountNicknameDTO,
			detail: { operationId: "putSharesNicknamesByFinancialAccountId", tags: ["Data sharing"] },
			params: t.Object({ financialAccountId: t.String({ maxLength: 36 }) }),
			response: AccountNicknameReturn,
		},
	)
	.post("/", async ({ request, body }) => createDataShare(await requireUserId(request), body), {
		body: CreateDataShareDTO,
		detail: { operationId: "postShares", tags: ["Data sharing"] },
		response: DataShareReturn,
	})
	.post(
		"/:id/accept",
		async ({ request, params }) => respondDataShare(await requireUserId(request), params.id, "ACCEPTED"),
		{
			detail: { operationId: "postSharesByIdAccept", tags: ["Data sharing"] },
			params,
			response: DataShareReturn,
		},
	)
	.post(
		"/:id/decline",
		async ({ request, params }) => respondDataShare(await requireUserId(request), params.id, "DECLINED"),
		{
			detail: { operationId: "postSharesByIdDecline", tags: ["Data sharing"] },
			params,
			response: DataShareReturn,
		},
	)
	.post(
		"/:id/revoke",
		async ({ request, params }) => revokeDataShare(await requireUserId(request), params.id),
		{
			detail: { operationId: "postSharesByIdRevoke", tags: ["Data sharing"] },
			params,
			response: DataShareReturn,
		},
	)
	.put(
		"/:id/color",
		async ({ request, params, body }) =>
			setDataShareColor(await requireUserId(request), params.id, body.color),
		{
			body: DataShareColorDTO,
			detail: { operationId: "putSharesByIdColor", tags: ["Data sharing"] },
			params,
			response: DataShareReturn,
		},
	)
	.put(
		"/:id/rules",
		async ({ request, params, body }) =>
			replaceDataShareRules(await requireUserId(request), params.id, body.rules),
		{
			body: DataShareRulesDTO,
			detail: { operationId: "putSharesByIdRules", tags: ["Data sharing"] },
			params,
			response: DataShareReturn,
		},
	)
	.delete(
		"/:id/rules/:ruleId",
		async ({ request, params }) =>
			removeDataShareRule(await requireUserId(request), params.id, params.ruleId),
		{
			detail: { operationId: "deleteSharesByIdRulesByRuleId", tags: ["Data sharing"] },
			params: t.Object({ id: t.String({ maxLength: 36 }), ruleId: t.String({ maxLength: 36 }) }),
			response: DataShareReturn,
		},
	);
