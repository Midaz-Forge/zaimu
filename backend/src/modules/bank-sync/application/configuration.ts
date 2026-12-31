import { resolveAccountAsset } from "~/modules/accounts/application/account-assets";
import { assertSupportedCurrency } from "~/modules/currencies/application/currency-defaults";
import { ensureAccountCoverage } from "~/modules/yield-calendar/ensure-coverage";
import { HttpException } from "~/shared/errors";
import { executeRaw, queryRaw, withRawTransaction } from "~/shared/infra/sql";
import { ConnectionConflict } from "../domain/errors";
import { type ConnectionHolder, connectionHolder } from "../domain/holder";
import type { BankSyncProvider } from "../domain/provider";
import type { ConnectInput, RemoteAccount, RemoteConnection } from "../domain/remote";
import { hashTaxId } from "../domain/tax-id-hash";
import { findProvider, getProvider, listProviders } from "../infra/providers";
import type { Binding } from "./candidates";
import { providerInstitutionLinks, scheduleInstitutionSync } from "./institution-links";

export interface ConnectionRow extends Record<string, unknown> {
	id: string;
	logoUrl: string | null;
	provider: string;
	externalId: string;
	institutionId: string | null;
	bankName: string;
	status: string;
	bankUpdatedAt: Date | null;
	holderTaxIdEnding: string | null;
	holderTaxIdLabel: string | null;
	remoteAccounts: RemoteAccount[];
}
const FALLBACK_BANK_NAME = "Banco conectado";

export async function lockConfiguration(userId: string) {
	await executeRaw(`INSERT INTO "BankSyncConfig" ("userId") VALUES ($1) ON CONFLICT DO NOTHING`, [userId]);
	await queryRaw('SELECT "userId" FROM "BankSyncConfig" WHERE "userId"=$1 FOR UPDATE', [userId]);
}
function connectionView(c: ConnectionRow, bindings: Binding[]) {
	return {
		bankName: c.bankName,
		bankUpdatedAt: c.bankUpdatedAt?.toISOString() ?? null,
		bindings: bindings
			.filter(b => b.connectionId === c.id)
			.map(b => ({
				connectionId: b.connectionId,
				creditCardId: b.creditCardId,
				financialAccountId: b.financialAccountId,
				id: b.id,
				paused: b.paused,
				remoteAccountId: b.remoteAccountId,
			})),
		externalId: c.externalId,
		holder:
			c.holderTaxIdLabel && c.holderTaxIdEnding
				? { ending: c.holderTaxIdEnding, label: c.holderTaxIdLabel }
				: null,
		id: c.id,
		institutionId: c.institutionId,
		logoUrl: c.logoUrl,
		provider: c.provider,
		remoteAccounts: c.remoteAccounts.map(a => ({
			accountNumber: a.accountNumber ?? null,
			branchCode: a.branchCode ?? null,
			cardNetwork: a.cardNetwork ?? null,
			currencyCode: a.currencyCode ?? "BRL",
			id: a.id,
			kind: a.kind,
			lastFourDigits: a.lastFourDigits ?? null,
			name: a.name,
		})),
		status: c.status,
	};
}
/** Bank sync is offered per country: only providers serving the user's country are usable. */
export async function userCountry(userId: string) {
	const [user] = await queryRaw<{ preferredCountry: string | null }>(
		'SELECT "preferredCountry" FROM "user" WHERE "id"=$1',
		[userId],
	);
	return user?.preferredCountry ?? null;
}
const servesCountry = (provider: BankSyncProvider, country: string | null) =>
	Boolean(country && provider.credentials[country]);
/** Countries where at least one configured provider works; public so the menu can hide the screen. */
export const supportedCountries = () =>
	[
		...new Set(
			listProviders()
				.filter(provider => provider.available())
				.flatMap(provider => Object.keys(provider.credentials)),
		),
	].toSorted();
function providerForCountry(providerId: string, country: string | null) {
	const provider = getProvider(providerId);
	if (!servesCountry(provider, country))
		throw new HttpException("Sincronização bancária indisponível no seu país", 403);
	return provider;
}
export async function getConfiguration(userId: string) {
	const [[config], connections, country] = await Promise.all([
		queryRaw<{ lastQueriedAt: Date | null }>(
			'SELECT "lastQueriedAt" FROM "BankSyncConfig" WHERE "userId"=$1',
			[userId],
		),
		queryRaw<ConnectionRow>(
			`SELECT c."id", c."provider", c."externalId", c."institutionId", c."bankName", c."status", c."bankUpdatedAt", c."holderTaxIdLabel", c."holderTaxIdEnding", c."remoteAccounts", COALESCE(l."logoUrl", i."logoUrl") AS "logoUrl" FROM "BankSyncConnection" c LEFT JOIN "FinancialInstitutionProviderLink" l ON l."provider"=c."provider" AND l."externalId"=c."institutionId" LEFT JOIN "FinancialInstitution" i ON i."id"=l."institutionId" WHERE c."userId"=$1 ORDER BY c."createdAt", c."id"`,
			[userId],
		),
		userCountry(userId),
	]);
	const bindings = await queryRaw<Binding>(
		`SELECT b.* FROM "BankSyncBinding" b JOIN "BankSyncConnection" c ON c."id"=b."connectionId" WHERE c."userId"=$1`,
		[userId],
	);
	return {
		connections: connections.map(c => connectionView(c, bindings)),
		country,
		lastQueriedAt: config?.lastQueriedAt?.toISOString() ?? null,
		providers: listProviders().map(p => ({
			available: p.available() && servesCountry(p, country),
			countries: Object.keys(p.credentials),
			credentials: (country && p.credentials[country]) || null,
			id: p.id,
			name: p.name,
			webhooks: p.available() && p.webhookEnabled(),
		})),
	};
}
/** Provider institutions with the Zaimu institution they map to; logos come from our storage once copied. */
export async function listInstitutions(userId: string, providerId: string) {
	const provider = providerForCountry(providerId, await userCountry(userId));
	const institutions = await provider.institutions();
	void scheduleInstitutionSync(provider, institutions);
	const links = new Map((await providerInstitutionLinks(provider.id)).map(link => [link.externalId, link]));
	return institutions.map(institution => {
		const link = links.get(institution.id);
		return {
			...institution,
			financialInstitutionId: link?.institutionId ?? null,
			logoUrl: link?.logoUrl ?? institution.logoUrl,
		};
	});
}
export async function connectionById(userId: string, connectionId: string) {
	const { connections } = await getConfiguration(userId);
	const view = connections.find(c => c.id === connectionId);
	if (!view) throw new HttpException("Conexão não encontrada", 404);
	return view;
}
const hasDigits = (value: string, length: number) => new RegExp(`^\\d{${length}}$`).test(value);
export function assertTaxIds(
	input: Pick<ConnectInput, "taxId" | "businessTaxId">,
	credentials: NonNullable<BankSyncProvider["credentials"][string]>,
) {
	const { business, personal } = credentials;
	if (!hasDigits(input.taxId, personal.digits))
		throw new HttpException(`${personal.label} inválido: informe ${personal.digits} dígitos`, 422);
	if (!input.businessTaxId) return;
	if (!business) throw new HttpException("Conexão empresarial indisponível no seu país", 422);
	if (!hasDigits(input.businessTaxId, business.digits))
		throw new HttpException(`${business.label} inválido: informe ${business.digits} dígitos`, 422);
}
/** Business-only institutions require the company document; personal-only ones reject it. */
export function assertInstitutionTaxIds(
	input: Pick<ConnectInput, "businessTaxId">,
	type: "PERSONAL" | "BUSINESS" | "BOTH",
) {
	if (input.businessTaxId && type === "PERSONAL")
		throw new HttpException("Esta instituição não aceita conta empresarial", 422);
	if (!input.businessTaxId && type === "BUSINESS")
		throw new HttpException("Esta instituição é exclusivamente empresarial: informe o CNPJ", 422);
}
/** Inserts or updates the connection for this user. Returns null when another user owns the external id. */
async function persistConnection(
	userId: string,
	provider: string,
	remote: Pick<RemoteConnection, "externalId" | "status" | "institutionId" | "updatedAt" | "bankName"> & {
		accounts: RemoteAccount[] | null;
	},
	fallbackName: string | null,
	holder: ConnectionHolder,
	holderHash: string | null,
) {
	return withRawTransaction(async () => {
		await lockConfiguration(userId);
		const [row] = await queryRaw<{ id: string }>(
			`INSERT INTO "BankSyncConnection" ("id", "userId", "provider", "externalId", "institutionId", "bankName", "status", "bankUpdatedAt", "remoteAccounts", "holderTaxIdLabel", "holderTaxIdEnding", "holderTaxIdHash") VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$11,$12,$13)
  ON CONFLICT ("provider", "externalId") DO UPDATE SET "institutionId"=COALESCE(EXCLUDED."institutionId", "BankSyncConnection"."institutionId"), "bankName"=EXCLUDED."bankName", "status"=EXCLUDED."status", "bankUpdatedAt"=COALESCE(EXCLUDED."bankUpdatedAt", "BankSyncConnection"."bankUpdatedAt"), "remoteAccounts"=CASE WHEN $10 THEN EXCLUDED."remoteAccounts"::jsonb ELSE "BankSyncConnection"."remoteAccounts"::jsonb END, "holderTaxIdLabel"=EXCLUDED."holderTaxIdLabel", "holderTaxIdEnding"=EXCLUDED."holderTaxIdEnding", "holderTaxIdHash"=EXCLUDED."holderTaxIdHash"
  WHERE "BankSyncConnection"."userId"=EXCLUDED."userId" RETURNING "id"`,
			[
				crypto.randomUUID(),
				userId,
				provider,
				remote.externalId,
				remote.institutionId,
				remote.bankName ?? fallbackName ?? FALLBACK_BANK_NAME,
				remote.status,
				remote.updatedAt,
				JSON.stringify(remote.accounts ?? []),
				remote.accounts !== null,
				holder.label,
				holder.ending,
				holderHash,
			],
		);
		return row?.id ?? null;
	});
}
const ownedElsewhere = () =>
	new HttpException("Este consentimento já está vinculado a outro usuário deste servidor", 409);

/** A pending consent can be replaced only while no other connection points at it. */
async function revokePendingConsent(provider: BankSyncProvider, externalId: string, connectionId: string) {
	const [used] = await queryRaw<{ id: string }>(
		'SELECT "id" FROM "BankSyncConnection" WHERE "provider"=$1 AND "externalId"=$2 AND "id"<>$3',
		[provider.id, externalId, connectionId],
	);
	if (used) return false;
	await provider.revoke(externalId);
	return true;
}
/**
 * Creates a consent at the provider; an existing one (conflict) is adopted instead of failing. With
 * `replacingFor`, a pending consent whose link can no longer be read is revoked and created again.
 */
async function startConsent(
	provider: BankSyncProvider,
	input: ConnectInput,
	replacingFor?: string,
): Promise<{
	authorizeUrl: string | null;
	availableAt: string | null;
	externalId: string;
	status: string;
}> {
	try {
		// CPF/CNPJ travel only in this request; only their masked ending and a keyed fingerprint are stored.
		const { authorizeUrl, availableAt, externalId, status } = await provider.connect(input);
		return { authorizeUrl, availableAt, externalId, status };
	} catch (error) {
		if (!(error instanceof ConnectionConflict)) throw error;
		if (error.reason === "IN_PROGRESS")
			throw new HttpException(
				"Já existe uma autorização sendo criada para este banco. Aguarde alguns segundos.",
				409,
			);
		if (!error.externalId) throw new HttpException("Conflito ao criar a conexão no provedor", 409);
		if (
			replacingFor &&
			error.reason === "LINK_ACTIVE" &&
			(await revokePendingConsent(provider, error.externalId, replacingFor))
		)
			// Retried once: a second conflict is reported as usual.
			return startConsent(provider, input);
		return {
			authorizeUrl: null as string | null,
			availableAt: error.availableAt,
			externalId: error.externalId,
			status: error.reason === "ALREADY_AUTHORISED" ? "AUTHORISED" : "AWAITING_AUTHORIZATION",
		};
	}
}

export async function createConnection(userId: string, input: ConnectInput & { provider: string }) {
	const country = await userCountry(userId);
	const provider = providerForCountry(input.provider, country);
	const credentials = provider.credentials[country as string]!;
	assertTaxIds(input, credentials);
	const institution = (await provider.institutions()).find(i => i.id === input.institutionId);
	if (!institution) throw new HttpException("Instituição não encontrada", 422);
	assertInstitutionTaxIds(input, institution.type);
	const { authorizeUrl, availableAt, externalId, status } = await startConsent(provider, input);
	const remote =
		status === "AUTHORISED"
			? await provider.connection(externalId)
			: {
					accounts: null,
					bankName: institution.name,
					externalId,
					institutionId: institution.id,
					status,
					updatedAt: null,
				};
	const connectionId = await persistConnection(
		userId,
		provider.id,
		{
			...remote,
			accounts: remote.status === "AUTHORISED" ? remote.accounts : null,
			bankName: remote.bankName ?? institution.name,
			institutionId: remote.institutionId ?? institution.id,
		},
		institution.name,
		connectionHolder(input, credentials),
		hashTaxId(input.businessTaxId ?? input.taxId),
	);
	if (!connectionId) throw ownedElsewhere();
	return { authorizeUrl, availableAt, connection: await connectionById(userId, connectionId) };
}
/** Creates a new consent for a connection whose authorization expired, keeping its id, bindings and history. */
export async function reauthorizeConnection(
	userId: string,
	connectionId: string,
	input: Pick<ConnectInput, "taxId" | "businessTaxId">,
) {
	const [connection] = await queryRaw<{
		provider: string;
		externalId: string;
		institutionId: string | null;
		status: string;
	}>(
		'SELECT "provider", "externalId", "institutionId", "status" FROM "BankSyncConnection" WHERE "id"=$1 AND "userId"=$2',
		[connectionId, userId],
	);
	if (!connection) throw new HttpException("Conexão não encontrada", 404);
	if (connection.status === "AUTHORISED") throw new HttpException("Esta conexão já está autorizada", 409);
	if (!connection.institutionId) throw new HttpException("Instituição da conexão desconhecida", 422);
	const country = await userCountry(userId);
	const provider = providerForCountry(connection.provider, country);
	const credentials = provider.credentials[country as string]!;
	assertTaxIds(input, credentials);
	const institution = (await provider.institutions()).find(i => i.id === connection.institutionId);
	if (!institution) throw new HttpException("Instituição não encontrada", 422);
	assertInstitutionTaxIds(input, institution.type);
	const consent = await startConsent(provider, { ...input, institutionId: institution.id }, connectionId);
	const remote =
		consent.status === "AUTHORISED"
			? await provider.connection(consent.externalId)
			: {
					accounts: null,
					bankName: institution.name,
					externalId: consent.externalId,
					institutionId: institution.id,
					status: consent.status,
					updatedAt: null,
				};
	const holder = connectionHolder(input, credentials);
	await withRawTransaction(async () => {
		await lockConfiguration(userId);
		const [taken] = await queryRaw<{ id: string }>(
			'SELECT "id" FROM "BankSyncConnection" WHERE "provider"=$1 AND "externalId"=$2 AND "id"<>$3',
			[provider.id, consent.externalId, connectionId],
		);
		if (taken) throw ownedElsewhere();
		await executeRaw(
			`UPDATE "BankSyncConnection" SET "externalId"=$3, "holderTaxIdLabel"=$8, "holderTaxIdEnding"=$9, "holderTaxIdHash"=$10, "status"=$4, "bankUpdatedAt"=COALESCE($5, "bankUpdatedAt"), "remoteAccounts"=CASE WHEN $6 THEN $7::jsonb ELSE "remoteAccounts"::jsonb END WHERE "id"=$1 AND "userId"=$2`,
			[
				connectionId,
				userId,
				consent.externalId,
				remote.status,
				remote.updatedAt,
				remote.status === "AUTHORISED",
				JSON.stringify(remote.accounts ?? []),
				holder.label,
				holder.ending,
				hashTaxId(input.businessTaxId ?? input.taxId),
			],
		);
	});
	return {
		authorizeUrl: consent.authorizeUrl,
		availableAt: consent.availableAt,
		connection: await connectionById(userId, connectionId),
	};
}
/** Pulls the consent and its accounts and stores them. Non-authorised consents keep the known accounts. */
export async function applyRemoteConnection(userId: string, connectionId: string, remote: RemoteConnection) {
	await withRawTransaction(async () => {
		await lockConfiguration(userId);
		await executeRaw(
			`UPDATE "BankSyncConnection" SET "status"=$3, "bankUpdatedAt"=COALESCE($4, "bankUpdatedAt"), "bankName"=COALESCE($5, "bankName"), "institutionId"=COALESCE($6, "institutionId"), "remoteAccounts"=CASE WHEN $7 THEN $8::jsonb ELSE "remoteAccounts"::jsonb END WHERE "id"=$1 AND "userId"=$2`,
			[
				connectionId,
				userId,
				remote.status,
				remote.updatedAt,
				remote.bankName,
				remote.institutionId,
				remote.status === "AUTHORISED",
				JSON.stringify(remote.accounts),
			],
		);
	});
}
export async function refreshConnection(userId: string, connectionId: string) {
	const [connection] = await queryRaw<{ provider: string; externalId: string }>(
		'SELECT "provider", "externalId" FROM "BankSyncConnection" WHERE "id"=$1 AND "userId"=$2',
		[connectionId, userId],
	);
	if (!connection) throw new HttpException("Conexão não encontrada", 404);
	const remote = await getProvider(connection.provider).connection(connection.externalId);
	await applyRemoteConnection(userId, connectionId, remote);
	return getConfiguration(userId);
}
export async function saveBinding(
	userId: string,
	connectionId: string,
	input: {
		remoteAccountId: string;
		financialAccountId?: string | null;
		creditCardId?: string | null;
		paused?: boolean;
	},
) {
	return withRawTransaction(async () => {
		await lockConfiguration(userId);
		const [connection] = await queryRaw<{ remoteAccounts: RemoteAccount[] }>(
			'SELECT "remoteAccounts" FROM "BankSyncConnection" WHERE "id"=$1 AND "userId"=$2',
			[connectionId, userId],
		);
		const remote = connection?.remoteAccounts.find(a => a.id === input.remoteAccountId);
		if (!remote) throw new HttpException("Conta remota não encontrada", 404);
		const card = remote.kind === "CREDIT";
		// Fixed income lands in a savings (renda fixa) account, never in a checking or cash one.
		const investment = remote.kind === "INVESTMENT";
		if (!input.financialAccountId && !input.creditCardId) {
			await executeRaw(
				'DELETE FROM "BankSyncBinding" WHERE "connectionId"=$1 AND "remoteAccountId"=$2',
				[connectionId, input.remoteAccountId],
			);
			return;
		}
		const currency = await assertSupportedCurrency(remote.currencyCode ?? "BRL");
		const [destination] = await queryRaw<{ id: string; currency: string; countryCode: string | null }>(
			card
				? `SELECT c."id", c."currency", a."countryCode" FROM "CreditCard" c JOIN "FinancialAccount" a ON a."id"=c."financialAccountId" WHERE c."id"=$1 AND a."userId"=$2`
				: `SELECT "id", "countryCode" FROM "FinancialAccount" WHERE "id"=$1 AND "userId"=$2 AND "type" IN (${investment ? "'SAVINGS'" : "'CHECKING','SAVINGS','CASH'"})`,
			[card ? input.creditCardId : input.financialAccountId, userId],
		);
		if (
			!destination ||
			(card && destination.currency !== currency) ||
			(card ? Boolean(input.financialAccountId) : Boolean(input.creditCardId)) ||
			(!card && remote.kind !== "BANK" && !investment)
		)
			throw new HttpException("Selecione um destino compatível pertencente à sua conta", 422);
		// A new account declares no asset until something moves it: linking it is that first use.
		if (!card)
			await resolveAccountAsset(destination.id, currency, { create: true, fiatOnly: true, userId });
		await ensureAccountCoverage(currency, destination.countryCode);
		await executeRaw(
			`INSERT INTO "BankSyncBinding" ("id", "connectionId", "remoteAccountId", "financialAccountId", "creditCardId", "paused") VALUES ($1,$2,$3,$4,$5,$6)
   ON CONFLICT ("connectionId", "remoteAccountId") DO UPDATE SET "financialAccountId"=EXCLUDED."financialAccountId", "creditCardId"=EXCLUDED."creditCardId", "paused"=EXCLUDED."paused", "syncedThrough"=NULL`,
			[
				crypto.randomUUID(),
				connectionId,
				input.remoteAccountId,
				input.financialAccountId ?? null,
				input.creditCardId ?? null,
				input.paused ?? false,
			],
		);
	});
}
/** Revokes at the provider (best effort) and then removes local state. Records and identities are kept. */
export async function disconnect(userId: string, connectionId?: string) {
	const connections = await queryRaw<{ id: string; provider: string; externalId: string }>(
		`SELECT "id", "provider", "externalId" FROM "BankSyncConnection" WHERE "userId"=$1 ${connectionId ? 'AND "id"=$2' : ""}`,
		connectionId ? [userId, connectionId] : [userId],
	);
	if (connectionId && !connections.length) throw new HttpException("Conexão não encontrada", 404);
	for (const connection of connections) {
		const provider = findProvider(connection.provider);
		if (!provider?.available()) continue;
		// A failed revocation must not strand the local session; the consent can be adopted again on reconnect.
		await provider
			.revoke(connection.externalId)
			.catch(() => console.warn("Bank sync consent revocation failed"));
	}
	await withRawTransaction(async () => {
		await lockConfiguration(userId);
		await executeRaw(
			`DELETE FROM "BankSyncBinding" WHERE "connectionId" IN (SELECT "id" FROM "BankSyncConnection" WHERE "userId"=$1 ${connectionId ? 'AND "id"=$2' : ""})`,
			connectionId ? [userId, connectionId] : [userId],
		);
		await executeRaw(
			`DELETE FROM "BankSyncConnection" WHERE "userId"=$1 ${connectionId ? 'AND "id"=$2' : ""}`,
			connectionId ? [userId, connectionId] : [userId],
		);
		if (!connectionId)
			await executeRaw(
				`UPDATE "BankSyncRun" SET "status"='CANCELED', "finishedAt"=now(), "lockedUntil"=NULL WHERE "userId"=$1 AND "status" IN ('RUNNING','QUEUED')`,
				[userId],
			);
	});
}
