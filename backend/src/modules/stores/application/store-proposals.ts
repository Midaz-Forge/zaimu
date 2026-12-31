import { assertInstitutionReview } from "~/modules/accounts/domain/assert-institution-review";
import { normalizeStoreName } from "~/modules/stores/domain/normalize-store-name";
import { normalizeTags } from "~/modules/tags/application/tag-text";
import { HttpException } from "~/shared/errors";
import { queryRaw, withRawTransaction } from "~/shared/infra/sql";
import {
	DEFAULT_PATTERN_POSITION,
	isPatternPosition,
	type PatternPosition,
} from "../../../../../shared/pattern-position";
import { descriptionKey, isUsablePattern } from "../domain/description-key";
import { applyStoreNames } from "./apply-store-names";
import { listStorePatterns, sharedStoreName } from "./store-rules";

type Query = Parameters<Parameters<typeof withRawTransaction>[0]>[0];
export type StoreProposalKind = "UPDATE" | "MERGE" | "TAGS" | "PATTERN";
interface StoreRow extends Record<string, unknown> {
	id: string;
	mergedIntoId: string | null;
	name: string;
	normalizedName: string;
	version: number;
}
interface StoreProposalPayload {
	name?: string;
	/** Part of a bank description that names the store. */
	pattern?: string;
	position?: PatternPosition;
	tags?: string[];
	targetId?: string;
}
const MAX_PENDING_PROPOSALS_PER_USER = 20;
const MAX_NAME_LENGTH = 200;

async function lockStore(query: Query, id: string) {
	const [store] = await query<StoreRow>(
		`SELECT "id","name","normalizedName","mergedIntoId","version" FROM "Store" WHERE "id"=$1 AND "mergedIntoId" IS NULL FOR UPDATE`,
		[id],
	);
	if (!store) throw new HttpException("Loja não encontrada", 404);
	return store;
}

function proposedName(input: string | undefined) {
	const normalized = normalizeStoreName(input ?? "");
	if (!normalized.name || normalized.name.length > MAX_NAME_LENGTH)
		throw new HttpException(`Informe um nome de loja com até ${MAX_NAME_LENGTH} caracteres`, 400);
	return normalized;
}

async function assertNameAvailable(query: Query, normalizedName: string, storeId: string) {
	const [taken] = await query(
		`SELECT "id" FROM "Store" WHERE "normalizedName"=$1 AND "id"<>$2 AND "mergedIntoId" IS DISTINCT FROM $2`,
		[normalizedName, storeId],
	);
	if (taken) throw new HttpException("Já existe uma loja com esse nome. Sugira juntar as duas", 409);
}

/** The old name keeps leading to the store, so a form still carrying it never recreates the store. */
async function renameStore(query: Query, store: StoreRow, input: string | undefined) {
	const next = proposedName(input);
	await assertNameAvailable(query, next.normalizedName, store.id);
	await query(`DELETE FROM "Store" WHERE "normalizedName"=$1 AND "mergedIntoId"=$2`, [
		next.normalizedName,
		store.id,
	]);
	await query(
		`UPDATE "Store" SET "name"=$2,"normalizedName"=$3,"version"="version"+1,"updatedAt"=NOW() WHERE "id"=$1`,
		[store.id, next.name, next.normalizedName],
	);
	if (next.normalizedName !== store.normalizedName)
		await query(
			`INSERT INTO "Store" ("id","name","normalizedName","mergedIntoId") VALUES ($1,$2,$3,$4)`,
			[crypto.randomUUID(), store.name, store.normalizedName, store.id],
		);
}

async function storeTags(query: Query, storeId: string) {
	const rows = await query<{ tag: string }>(
		`SELECT "tag" FROM "StoreTag" WHERE "storeId"=$1 ORDER BY "tag" COLLATE "C"`,
		[storeId],
	);
	return rows.map(row => row.tag);
}

/** Only entries created from now on receive the tags; nothing already recorded changes. */
async function replaceStoreTags(query: Query, store: StoreRow, tags: string[] | undefined) {
	await query(`DELETE FROM "StoreTag" WHERE "storeId"=$1`, [store.id]);
	await query(`INSERT INTO "StoreTag" ("storeId","tag") SELECT $1,unnest($2::varchar[])`, [
		store.id,
		normalizeTags(tags),
	]);
	await query(`UPDATE "Store" SET "version"="version"+1,"updatedAt"=NOW() WHERE "id"=$1`, [store.id]);
}

function proposedPattern(input: string | undefined, position: PatternPosition | undefined) {
	const pattern = descriptionKey(input ?? "");
	const matchPosition = position ?? DEFAULT_PATTERN_POSITION;
	if (!isPatternPosition(matchPosition)) throw new HttpException("Posição inválida", 400);
	if (!isUsablePattern(pattern) || pattern.length > MAX_NAME_LENGTH)
		throw new HttpException("Padrão amplo demais: use o trecho que identifica a loja", 400);
	return { pattern, position: matchPosition };
}

/** Only purchases read from now on follow it; other users decide about the ones they already have. */
const saveStorePattern = (
	query: Query,
	store: StoreRow,
	pattern: string | undefined,
	position: PatternPosition | undefined,
) => {
	const values = proposedPattern(pattern, position);
	return query(
		`INSERT INTO "StorePattern" ("pattern","storeId","position") VALUES ($1,$2,$3) ON CONFLICT ("pattern") DO UPDATE SET "storeId"=EXCLUDED."storeId","position"=EXCLUDED."position"`,
		[values.pattern, store.id, values.position],
	);
};

/** Everything that pointed at `source` (cards, CNPJs, tags, older names) follows it into `target`. */
async function mergeStore(query: Query, source: StoreRow, targetId: string | undefined) {
	if (!targetId || targetId === source.id) throw new HttpException("Informe a loja de destino", 400);
	const target = await lockStore(query, targetId);
	await query(`UPDATE "CreditCard" SET "restrictedStoreId"=$2 WHERE "restrictedStoreId"=$1`, [
		source.id,
		target.id,
	]);
	await query(`UPDATE "FinancialAccount" SET "restrictedStoreId"=$2 WHERE "restrictedStoreId"=$1`, [
		source.id,
		target.id,
	]);
	await query(
		`INSERT INTO "StoreTaxId" ("storeId","taxId","source") SELECT $2,"taxId","source" FROM "StoreTaxId" WHERE "storeId"=$1
		 ON CONFLICT ("storeId","taxId") DO UPDATE SET "source"='USER',"updatedAt"=NOW() WHERE excluded."source"='USER'`,
		[source.id, target.id],
	);
	await query(`DELETE FROM "StoreTaxId" WHERE "storeId"=$1`, [source.id]);
	await query(
		`INSERT INTO "StoreTag" ("storeId","tag") SELECT $2::varchar,s."tag" FROM "StoreTag" s WHERE s."storeId"=$1
		 AND NOT EXISTS (SELECT 1 FROM "StoreTag" t WHERE t."storeId"=$2::varchar AND lower(t."tag")=lower(s."tag"))`,
		[source.id, target.id],
	);
	await query(`DELETE FROM "StoreTag" WHERE "storeId"=$1`, [source.id]);
	await query(
		`UPDATE "Store" SET "mergedIntoId"=$2,"version"="version"+1,"updatedAt"=NOW() WHERE "id"=$1 OR "mergedIntoId"=$1`,
		[source.id, target.id],
	);
}

async function applyProposal(
	query: Query,
	kind: StoreProposalKind,
	store: StoreRow,
	payload: StoreProposalPayload,
) {
	if (kind === "PATTERN") return saveStorePattern(query, store, payload.pattern, payload.position);
	if (kind === "TAGS") return replaceStoreTags(query, store, payload.tags);
	if (kind === "MERGE") await mergeStore(query, store, payload.targetId);
	else await renameStore(query, store, payload.name);
	await applyStoreNames(query, kind === "MERGE" ? payload.targetId : store.id);
}

/** An administrator edits the global catalog directly; the change is kept as an approved proposal. */
export async function editStore(
	adminId: string,
	storeId: string,
	kind: StoreProposalKind,
	payload: StoreProposalPayload,
) {
	return withRawTransaction(async query => {
		const store = await lockStore(query, storeId);
		const previousTags = kind === "TAGS" ? await storeTags(query, storeId) : undefined;
		await applyProposal(query, kind, store, payload);
		const id = crypto.randomUUID();
		await query(
			`INSERT INTO "StoreProposal" ("id","storeId","authorId","kind","status","baseVersion","payload","reviewerId","reviewedAt") VALUES ($1,$2,$3,$4,'APPROVED',$5,$6,$3,NOW())`,
			[
				id,
				storeId,
				adminId,
				kind,
				store.version,
				JSON.stringify({ ...payload, previousName: store.name, previousTags }),
			],
		);
		return { id, status: "APPROVED" };
	});
}

/** Adding a store is free; changing one that everybody sees waits for an administrator. */
export async function proposeStoreEdit(
	userId: string,
	storeId: string,
	kind: StoreProposalKind,
	payload: StoreProposalPayload,
) {
	return withRawTransaction(async query => {
		await query("SELECT pg_advisory_xact_lock(hashtext($1))", [`store-proposals:${userId}`]);
		const [pending] = await query<{ total: number }>(
			`SELECT COUNT(*)::int AS "total" FROM "StoreProposal" WHERE "authorId"=$1 AND "status"='PENDING'`,
			[userId],
		);
		if ((pending?.total ?? 0) >= MAX_PENDING_PROPOSALS_PER_USER)
			throw new HttpException("Aguarde a revisão das sugestões pendentes antes de enviar novas", 429);
		const store = await lockStore(query, storeId);
		const stored: StoreProposalPayload = {};
		if (kind === "UPDATE") {
			const next = proposedName(payload.name);
			if (next.name === store.name) throw new HttpException("Informe um nome diferente do atual", 400);
			await assertNameAvailable(query, next.normalizedName, storeId);
			stored.name = next.name;
		} else if (kind === "TAGS") {
			const tags = normalizeTags(payload.tags);
			const current = await storeTags(query, storeId);
			if (tags.length === current.length && tags.every(tag => current.includes(tag)))
				throw new HttpException("Informe tags diferentes das atuais", 400);
			stored.tags = tags;
		} else if (kind === "PATTERN") {
			const next = proposedPattern(payload.pattern, payload.position);
			stored.pattern = next.pattern;
			stored.position = next.position;
			if (sharedStoreName(await listStorePatterns(), stored.pattern) === store.name)
				throw new HttpException("Esse padrão já vale para todos", 409);
		} else {
			if (!payload.targetId || payload.targetId === storeId)
				throw new HttpException("Informe a loja de destino", 400);
			stored.targetId = (await lockStore(query, payload.targetId)).id;
		}
		const id = crypto.randomUUID();
		await query(
			`INSERT INTO "StoreProposal" ("id","storeId","authorId","kind","baseVersion","payload") VALUES ($1,$2,$3,$4,$5,$6)`,
			[
				id,
				storeId,
				userId,
				kind,
				store.version,
				JSON.stringify({ ...stored, previousName: store.name }),
			],
		);
		await query(
			`INSERT INTO "AppNotification" ("id","userId","type","payload")
			 SELECT gen_random_uuid()::text,"id",'STORE_REVIEW',$2::json FROM "user" WHERE "role" IN ('ADMIN','OWNER') AND "id"<>$1`,
			[userId, JSON.stringify({ proposalId: id, storeId })],
		);
		return { id, status: "PENDING" };
	});
}

/**
 * A pattern a user noticed always goes to review, but never holds back their own rule: false when there is nothing to
 * send (it already holds for everybody or waits for review) or the user has too many suggestions pending.
 */
export async function suggestStorePattern(
	userId: string,
	store: { id: string; name: string },
	pattern: string,
	position: PatternPosition = DEFAULT_PATTERN_POSITION,
) {
	if (sharedStoreName(await listStorePatterns(), pattern) === store.name) return false;
	const [pending] = await queryRaw<{ own: number; same: number }>(
		`SELECT COUNT(*) FILTER (WHERE "authorId"=$1)::int AS "own",
		   COUNT(*) FILTER (WHERE "kind"='PATTERN' AND "storeId"=$2 AND "payload"->>'pattern'=$3 AND COALESCE("payload"->>'position','CONTAINS')=$4)::int AS "same"
		 FROM "StoreProposal" WHERE "status"='PENDING'`,
		[userId, store.id, pattern, position],
	);
	if (pending.same || pending.own >= MAX_PENDING_PROPOSALS_PER_USER) return false;
	await proposeStoreEdit(userId, store.id, "PATTERN", { pattern, position });
	return true;
}

export async function reviewStoreProposal(
	reviewerId: string,
	id: string,
	action: "APPROVE" | "REJECT",
	reason?: string,
	confirmedVersion?: number,
) {
	return withRawTransaction(async query => {
		const [proposal] = await query<{
			authorId: string;
			baseVersion: number;
			kind: StoreProposalKind;
			payload: StoreProposalPayload;
			status: string;
			storeId: string;
		}>(`SELECT * FROM "StoreProposal" WHERE "id"=$1 FOR UPDATE`, [id]);
		if (!proposal) throw new HttpException("Proposta não encontrada", 404);
		const [store] = await query<StoreRow>(`SELECT * FROM "Store" WHERE "id"=$1 FOR UPDATE`, [
			proposal.storeId,
		]);
		assertInstitutionReview({
			action,
			baseVersion: proposal.baseVersion,
			confirmedVersion,
			currentVersion: store.version,
			reason,
			status: proposal.status,
		});
		if (action === "APPROVE") {
			if (store.mergedIntoId) throw new HttpException("A loja já foi juntada a outra", 409);
			await applyProposal(query, proposal.kind, store, proposal.payload);
		}
		const status = action === "REJECT" ? "REJECTED" : "APPROVED";
		await query(
			`UPDATE "StoreProposal" SET "status"=$2,"reviewerId"=$3,"reason"=$4,"reviewedAt"=NOW(),"updatedAt"=NOW() WHERE "id"=$1`,
			[id, status, reviewerId, reason ?? null],
		);
		if (proposal.authorId !== reviewerId)
			await query(
				`INSERT INTO "AppNotification" ("id","userId","type","payload") VALUES ($1,$2,'STORE_REVIEW_RESULT',$3)`,
				[
					crypto.randomUUID(),
					proposal.authorId,
					JSON.stringify({ proposalId: id, reason, status, storeId: store.id }),
				],
			);
		return { id, status };
	});
}
