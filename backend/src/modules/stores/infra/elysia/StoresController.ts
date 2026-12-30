import Elysia, { t } from "elysia";
import { requireUserId } from "~/modules/auth";
import { resolveStore } from "~/modules/stores/application/resolve-store";
import {
	editStore,
	proposeStoreEdit,
	reviewStoreProposal,
} from "~/modules/stores/application/store-proposals";
import { listSharedPatterns, removeStorePattern } from "~/modules/stores/application/store-rules";
import { withTags } from "~/modules/stores/application/store-tags";
import { storesForBankEntry } from "~/modules/stores/application/store-tax-ids";
import { normalizeStoreName } from "~/modules/stores/domain/normalize-store-name";
import { requireAdmin } from "~/modules/taxes/admin-access";
import { catalogFilterHash, catalogPage, decodeCatalogCursor } from "~/shared/application/catalog-pagination";
import { HttpException } from "~/shared/errors";
import { distributedCache } from "~/shared/infra/cache";
import { db, queryRaw, queryRows } from "~/shared/infra/sql";
import {
	StoreEditBody,
	StoreId,
	StoreItemReturn,
	StoreNameBody,
	StorePatternsReturn,
	StoreProposalMutationReturn,
	StoreReviewBody,
	StoreReviewProposalReturn,
} from "../dto/store";

const textCodec = "pg/text@1";
const boolCodec = "pg/bool@1";
const params = t.Object({ id: StoreId });

/**
 * Global store catalog page rows, without names replaced by a rename or merge. Projection and limit use the typed builder; only the
 * PostgreSQL-specific capabilities the builder lacks (public.normalize_search, strpos, COLLATE "C") are
 * expressed as typed, fully parameterized raw expressions. Order and cursor are byte-wise ("C") on (name, id).
 */
export const listStoreRows = (
	search: string,
	cursor: { id: string; name: string } | undefined,
	rowLimit: number,
) =>
	queryRows(
		db.sql.public.Store.select("id", "name")
			.where((fields, functions) => {
				const cName = functions.raw`${fields.name} COLLATE "C"`.returns(textCodec);
				const cId = functions.raw`${fields.id} COLLATE "C"`.returns(textCodec);
				return functions.and(
					functions.eq(fields.mergedIntoId, null),
					functions.raw`strpos(public.normalize_search(${fields.name}), public.normalize_search(${search})) > 0`.returns(
						boolCodec,
					),
					...(cursor
						? [
								functions.or(
									functions.gt(
										cName,
										functions.raw`${cursor.name}::text COLLATE "C"`.returns(textCodec),
									),
									functions.and(
										functions.eq(
											cName,
											functions.raw`${cursor.name}::text COLLATE "C"`.returns(
												textCodec,
											),
										),
										functions.gt(
											cId,
											functions.raw`${cursor.id}::text COLLATE "C"`.returns(textCodec),
										),
									),
								),
							]
						: []),
				);
			})
			.orderBy((fields, functions) => functions.raw`${fields.name} COLLATE "C"`.returns(textCodec), {
				direction: "asc",
			})
			.orderBy((fields, functions) => functions.raw`${fields.id} COLLATE "C"`.returns(textCodec), {
				direction: "asc",
			})
			.limit(rowLimit)
			.build(),
	);

export const StoresController = new Elysia({ prefix: "/stores" })
	.get(
		"/",
		async ({ request, query, set }) => {
			const userId = await requireUserId(request);
			const search = (query.search ?? "").trim();
			const limit = query.limit ?? 50;
			const hash = catalogFilterHash(userId, "stores", search);
			const cursor = decodeCatalogCursor(query.cursor, hash);
			const cached = await distributedCache.remember(
				userId,
				"stores:list",
				{ cursor: query.cursor, limit, search, version: 5 },
				async () => {
					const rows = await listStoreRows(search, cursor ?? undefined, limit + 1);
					const page = catalogPage(rows, limit, hash);
					return { ...page, items: await withTags(page.items) };
				},
			);
			set.headers.etag = cached.etag;
			set.headers["x-cache"] = cached.hit ? "HIT" : "MISS";
			if (request.headers.get("if-none-match") === cached.etag) {
				set.status = 304;
				return undefined as never;
			}
			return cached.value;
		},
		{
			detail: { operationId: "getStores", tags: ["Stores"] },
			query: t.Object({
				cursor: t.Optional(t.String()),
				limit: t.Optional(t.Integer({ maximum: 100, minimum: 1 })),
				search: t.Optional(t.String({ maxLength: 200 })),
			}),
			response: t.Object({
				hasMore: t.Boolean(),
				items: t.Array(StoreItemReturn),
				nextCursor: t.Union([t.String(), t.Null()]),
			}),
		},
	)
	.post(
		"/",
		async ({ body, request }) => {
			const userId = await requireUserId(request);
			if (!normalizeStoreName(body.name).name) throw new HttpException("Informe o nome da loja", 400);
			const store = await resolveStore(userId, body.name);
			if (!store) throw new HttpException("Loja não criada", 500);
			// Who added a store other people see is not disclosed.
			const [tagged] = await withTags([store]);
			return { ...tagged, userId: store.userId === userId ? userId : null };
		},
		{
			body: StoreNameBody,
			detail: { operationId: "postStores", tags: ["Stores"] },
		},
	)
	.get(
		"/suggested",
		async ({ query, request }) =>
			withTags(await storesForBankEntry(await requireUserId(request), query.entryId)),
		{
			detail: { operationId: "getStoresSuggested", tags: ["Stores"] },
			query: t.Object({ entryId: StoreId }),
			response: t.Array(StoreItemReturn),
		},
	)
	.get(
		"/patterns",
		async ({ request }) => {
			await requireAdmin(request);
			return listSharedPatterns();
		},
		{
			detail: { operationId: "getStoresPatterns", tags: ["Stores"] },
			response: StorePatternsReturn,
		},
	)
	.delete(
		"/patterns",
		async ({ query, request }) => {
			await requireAdmin(request);
			await removeStorePattern(query.pattern);
			return { success: true };
		},
		{
			detail: { operationId: "deleteStoresPatterns", tags: ["Stores"] },
			query: t.Object({ pattern: t.String({ maxLength: 200, minLength: 1 }) }),
			response: t.Object({ success: t.Boolean() }),
		},
	)
	.patch(
		"/:id",
		async ({ body, params: { id }, request }) =>
			editStore(await requireAdmin(request), id, body.kind, body),
		{
			body: StoreEditBody,
			detail: { operationId: "patchStoresById", tags: ["Stores"] },
			params,
			response: StoreProposalMutationReturn,
		},
	)
	.post(
		"/:id/proposals",
		async ({ body, params: { id }, request }) =>
			proposeStoreEdit(await requireUserId(request), id, body.kind, body),
		{
			body: StoreEditBody,
			detail: { operationId: "postStoresByIdProposals", tags: ["Stores"] },
			params,
			response: StoreProposalMutationReturn,
		},
	)
	.get(
		"/review/proposals",
		async ({ request }) => {
			await requireAdmin(request);
			return queryRaw<typeof StoreReviewProposalReturn.static>(
				`SELECT p."id",p."storeId",p."authorId",u."name" AS "authorName",p."kind",p."status",p."baseVersion",p."payload",p."reason",p."reviewedAt",p."createdAt",s."name",s."version",target."name" AS "targetName",ARRAY(SELECT st."tag" FROM "StoreTag" st WHERE st."storeId"=p."storeId" ORDER BY st."tag" COLLATE "C") AS "currentTags"
				 FROM "StoreProposal" p JOIN "Store" s ON s."id"=p."storeId" LEFT JOIN "user" u ON u."id"=p."authorId" LEFT JOIN "Store" target ON target."id"=p."payload"->>'targetId'
				 WHERE p."status"='PENDING' ORDER BY p."createdAt",p."id"`,
			);
		},
		{
			detail: { operationId: "getStoresReviewProposals", tags: ["Stores"] },
			response: t.Array(StoreReviewProposalReturn),
		},
	)
	.post(
		"/review/proposals/:id",
		async ({ body, params: { id }, request }) =>
			reviewStoreProposal(
				await requireAdmin(request),
				id,
				body.action,
				body.reason,
				body.confirmedVersion,
			),
		{
			body: StoreReviewBody,
			detail: { operationId: "postStoresReviewProposalsById", tags: ["Stores"] },
			params,
			response: StoreProposalMutationReturn,
		},
	);
