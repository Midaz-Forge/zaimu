import client from "./client-api";

export type DataSharePermission = "EDIT" | "VIEW";
export type DataShareScope = "ALL" | "ENTITY" | "INSTITUTION" | "RESOURCE_TYPE" | "TAG";
export type DataShareResourceType =
	| "BUDGETS"
	| "CHECKING_ACCOUNTS"
	| "CREDIT_CARDS"
	| "INVESTMENTS"
	| "LOANS"
	| "RECURRING"
	| "REWARDS"
	| "SAVINGS";
export type DataShareEntityType = "BUDGET" | "FINANCIAL_ACCOUNT" | "LOAN" | "RECURRENCE";
/** A preset key or a free `#rrggbb` colour. Legacy keys (indigo, sky, violet) fall back to automatic. */
export type DataShareColor =
	"amber" | "emerald" | "orange" | "pink" | "rose" | "teal" | `#${string}` | (string & {});
export type DataShareStatus = "ACCEPTED" | "DECLINED" | "PENDING" | "REVOKED";

export interface DataShareRuleInput {
	entityId?: null | string;
	entityType?: DataShareEntityType | null;
	institutionId?: null | string;
	permission: DataSharePermission;
	resourceType?: DataShareResourceType | null;
	scope: DataShareScope;
	tag?: null | string;
}
export interface DataShareRule extends Required<DataShareRuleInput> {
	id: string;
	/** Display name of the institution, entity or tag the rule points at. */
	label: null | string;
}
export interface DataShare {
	contactId: string;
	createdAt: string;
	id: string;
	ownerEmail: string;
	ownerId: string;
	ownerName: string;
	/** Colour the recipient picked for this sharer; null keeps the automatic one. */
	recipientColor: DataShareColor | null;
	recipientEmail: string;
	recipientId: string;
	recipientName: string;
	respondedAt: null | string;
	revokedAt: null | string;
	rules: DataShareRule[];
	status: DataShareStatus;
}

export interface AccountNickname {
	financialAccountId: string;
	nickname: null | string;
}

/** Mutual association between two people; by itself it exposes no financial data. */
export interface Contact {
	/** The person's account name, unaffected by the nickname the user gave them. */
	accountName: string;
	createdAt: string;
	/** Shared-debt connection attached to this contact, when active. */
	debtConnection: {
		direction: "RECEIVED" | "SENT";
		id: string;
		status: "ACCEPTED" | "PENDING";
	} | null;
	direction: "RECEIVED" | "SENT";
	email: string;
	id: string;
	image: null | string;
	name: string;
	/** User id of the other person. */
	personId: string;
	status: "ACCEPTED" | "PENDING";
}

const base = "/shares";
const shareUrl = (id: string, suffix = "") => `${base}/${encodeURIComponent(id)}${suffix}`;

export const dataShares = {
	accept: async (id: string) =>
		(await client<DataShare>({ method: "POST", url: shareUrl(id, "/accept") })).data,
	color: async (id: string, color: DataShareColor | null) =>
		(await client<DataShare>({ data: { color }, method: "PUT", url: shareUrl(id, "/color") })).data,
	create: async (data: { recipientEmail: string; rules: DataShareRuleInput[] }) =>
		(await client<DataShare>({ data, method: "POST", url: base })).data,
	decline: async (id: string) =>
		(await client<DataShare>({ method: "POST", url: shareUrl(id, "/decline") })).data,
	list: async (signal?: AbortSignal) =>
		(await client<DataShare[]>({ method: "GET", signal, url: base })).data,
	nicknames: async (signal?: AbortSignal) =>
		(await client<AccountNickname[]>({ method: "GET", signal, url: `${base}/nicknames` })).data,
	removeRule: async (id: string, ruleId: string) =>
		(
			await client<DataShare>({
				method: "DELETE",
				url: `${shareUrl(id, "/rules")}/${encodeURIComponent(ruleId)}`,
			})
		).data,
	replaceRules: async (id: string, rules: DataShareRuleInput[]) =>
		(await client<DataShare>({ data: { rules }, method: "PUT", url: shareUrl(id, "/rules") })).data,
	revoke: async (id: string) =>
		(await client<DataShare>({ method: "POST", url: shareUrl(id, "/revoke") })).data,
	setNickname: async (financialAccountId: string, nickname: null | string) =>
		(
			await client<AccountNickname>({
				data: { nickname },
				method: "PUT",
				url: `${base}/nicknames/${encodeURIComponent(financialAccountId)}`,
			})
		).data,
};

const contactUrl = (id: string, suffix = "") => `${base}/contacts/${encodeURIComponent(id)}${suffix}`;

export const contacts = {
	accept: async (id: string) =>
		(await client<Contact>({ method: "POST", url: contactUrl(id, "/accept") })).data,
	decline: async (id: string) =>
		(await client<Contact>({ method: "POST", url: contactUrl(id, "/decline") })).data,
	invite: async (email: string) =>
		(await client<Contact>({ data: { email }, method: "POST", url: `${base}/contacts` })).data,
	list: async (signal?: AbortSignal) =>
		(await client<Contact[]>({ method: "GET", signal, url: `${base}/contacts` })).data,
	remove: async (id: string) => (await client<Contact>({ method: "DELETE", url: contactUrl(id) })).data,
	rename: async (id: string, name: null | string) =>
		(await client<Contact>({ data: { name }, method: "PATCH", url: contactUrl(id) })).data,
};
