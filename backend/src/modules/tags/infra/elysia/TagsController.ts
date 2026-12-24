import Elysia, { t } from "elysia";
import { requireViewContext, type ViewContext } from "~/modules/auth/view-context";
import { budgetScopeSql, scopeValues } from "~/modules/sharing/application/shared-scope";
import { catalogFilterHash, catalogPage, decodeCatalogCursor } from "~/shared/application/catalog-pagination";
import { queryRaw } from "~/shared/infra/sql";
import { TagPageReturn } from "./TagsDTO";

/**
 * Distinct tag texts the view can pick: the viewer's own tags plus tags shared by accepted owners,
 * deduplicated by text. A tag budget uses its tag like a record does, so visible live budgets count too.
 * Order and cursor are byte-wise ("C") on the text.
 */
export const listTagRows = (
	view: ViewContext,
	search: string,
	cursor: { id: string; name: string } | undefined,
	rowLimit: number,
) =>
	queryRaw<{ name: string }>(
		`SELECT used."tag" AS "name" FROM (
  SELECT assignment."tag" FROM "TagAssignment" assignment
  WHERE (assignment."userId"=$1 AND cardinality($2::varchar[])>0)
   OR ($6::boolean AND (assignment."userId", assignment."tag") IN (SELECT shared."ownerId", shared."tag" FROM public.zaimu_shared_tags($1) shared WHERE shared."ownerId"=ANY($2::varchar[])))
  UNION ALL
  SELECT budget."tag" FROM "MonthlyBudget" budget
  WHERE budget."tag" IS NOT NULL AND budget."deletedAt" IS NULL AND ${budgetScopeSql(view, "budget", { actor: "$1", owners: "$2" })}
 ) used
 WHERE strpos(public.normalize_search(used."tag"), public.normalize_search($3::text)) > 0
 AND ($4::text IS NULL OR used."tag" COLLATE "C" > $4::text COLLATE "C")
 GROUP BY used."tag" ORDER BY used."tag" COLLATE "C" ASC LIMIT $5`,
		[...scopeValues(view), search, cursor?.name ?? null, rowLimit, view.includeShared],
	);

export const TagsController = new Elysia({ prefix: "/tags" }).get(
	"/",
	async ({ request, query }) => {
		const view = await requireViewContext(request);
		const userId = view.actorId;
		const search = (query.search ?? "").trim();
		const limit = query.limit ?? 50;
		const hash = catalogFilterHash(userId, "tags", view.includeShared ? `${view.key}|${search}` : search);
		const cursor = decodeCatalogCursor(query.cursor, hash);
		// Derived from records written all over the app, so it is read live instead of cached.
		const rows = await listTagRows(view, search, cursor ?? undefined, limit + 1);
		const page = catalogPage(
			rows.map(row => ({ id: row.name, name: row.name })),
			limit,
			hash,
		);
		return { ...page, items: page.items.map(item => ({ name: item.name })) };
	},
	{
		detail: { operationId: "getTags", tags: ["Tags"] },
		query: t.Object({
			cursor: t.Optional(t.String()),
			limit: t.Optional(t.Integer({ maximum: 100, minimum: 1 })),
			search: t.Optional(t.String({ maxLength: 200 })),
		}),
		response: TagPageReturn,
	},
);
