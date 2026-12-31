import { randomUUID } from "node:crypto";
import { validateTaxBrackets } from "@zaimu/finance/yield-tax";
import Elysia, { t } from "elysia";
import { tomorrow } from "~/modules/accounts/application/schedule-financial-account-yield-rate";
import { requireUserId } from "~/modules/auth";
import { listAdminUsers, setAdminUserRole } from "~/modules/auth/admin-users";
import { enqueueAccountYieldRecalculation } from "~/modules/reference-rates/application/reference-rate-jobs";
import { HttpException } from "~/shared/errors";
import { db, executeStatement, queryFirst, queryRows, withRawTransaction } from "~/shared/infra/sql";
import { requireAdmin, requireOwner } from "./admin-access";
import { listCardTaxRules, saveCardTaxRule, setCardTaxRuleActive } from "./card-tax-rules";
import { loadTaxCatalog } from "./catalog";

const Bracket = t.Object({
	rate: t.Number({ maximum: 100, minimum: 0 }),
	upToDays: t.Nullable(t.Integer({ minimum: 0 })),
});
const Version = t.Object({
	applicationOrder: t.Integer(),
	brackets: t.Array(Bracket),
	effectiveDate: t.String(),
});
const Definition = t.Object({
	id: t.String(),
	isActive: t.Boolean(),
	name: t.String(),
	versions: t.Array(Version),
});
const PatternPosition = t.Union([
	t.Literal("STARTS"),
	t.Literal("ENDS"),
	t.Literal("CONTAINS"),
	t.Literal("EXACT"),
]);
const CardTaxRuleBody = t.Object({
	code: t.String({ maxLength: 40, minLength: 2 }),
	countryCode: t.String({ maxLength: 2, minLength: 2 }),
	currency: t.String({ maxLength: 3, minLength: 3 }),
	descriptionPattern: t.String({ maxLength: 200, minLength: 1 }),
	descriptionPosition: t.Optional(PatternPosition),
	exclusionPattern: t.Optional(t.Nullable(t.String({ maxLength: 200 }))),
	exclusionPosition: t.Optional(PatternPosition),
	feeName: t.Optional(t.Nullable(t.String({ maxLength: 100 }))),
	isActive: t.Optional(t.Boolean()),
	name: t.String({ maxLength: 100, minLength: 1 }),
	ratePercent: t.Number({ maximum: 100, minimum: 0 }),
});
const CardTaxRuleReturn = t.Object({
	code: t.String(),
	countryCode: t.String(),
	createdAt: t.String(),
	currency: t.String(),
	descriptionPattern: t.String(),
	descriptionPosition: PatternPosition,
	exclusionPattern: t.Nullable(t.String()),
	exclusionPosition: PatternPosition,
	feeName: t.Nullable(t.String()),
	id: t.String(),
	isActive: t.Boolean(),
	name: t.String(),
	ratePercent: t.Number(),
	updatedAt: t.String(),
});
const SaveTax = t.Object({
	applicationOrder: t.Integer({ maximum: 100000, minimum: 0 }),
	brackets: t.Array(Bracket, { maxItems: 100, minItems: 1 }),
	name: t.String({ maxLength: 100, minLength: 1 }),
});
async function saveTax(body: typeof SaveTax.static, id?: string) {
	try {
		validateTaxBrackets(body.brackets);
	} catch (error) {
		throw new HttpException((error as Error).message, 400);
	}
	const name = body.name.trim();
	if (!name) throw new HttpException("Informe nome do imposto", 400);
	const taxId = id ?? randomUUID();
	const date = tomorrow().toISOString().slice(0, 10);
	await withRawTransaction(async query => {
		if (id) {
			const rows = await queryRows(
				db.sql.public.taxDefinition
					.update({ name })
					.where((fields, functions) => functions.eq(fields.id, id))
					.returning("id")
					.build(),
			);
			if (!rows.length) throw new HttpException("Imposto não encontrado", 404);
		} else
			await executeStatement(
				db.sql.public.taxDefinition.insert([{ id: taxId, isActive: true, name }]).build(),
			);
		await query(
			`INSERT INTO "taxDefinitionVersion" ("id","taxDefinitionId","effectiveDate","applicationOrder","brackets") VALUES ($1,$2,$3,$4,$5::json) ON CONFLICT ("taxDefinitionId","effectiveDate") DO UPDATE SET "applicationOrder"=EXCLUDED."applicationOrder","brackets"=EXCLUDED."brackets"`,
			[randomUUID(), taxId, date, body.applicationOrder, JSON.stringify(body.brackets)],
		);
		const accounts = await queryRows(
			db.sql.public.FinancialAccount.select("id")
				.where((fields, functions) => functions.ne(fields.type, "CREDIT_CARD"))
				.build(),
		);
		for (const account of accounts)
			await enqueueAccountYieldRecalculation(account.id, tomorrow(), `tax:${taxId}:${Date.now()}`);
	});
	return { id: taxId };
}
export const TaxesController = new Elysia()
	.get("/tax-definitions", () => loadTaxCatalog(), { response: t.Array(Definition) })
	.get(
		"/admin/card-tax-rules",
		async ({ request }) => {
			await requireAdmin(request);
			return listCardTaxRules();
		},
		{ response: t.Array(CardTaxRuleReturn) },
	)
	.post(
		"/admin/card-tax-rules",
		async ({ request, body }) => {
			await requireAdmin(request);
			return saveCardTaxRule(body);
		},
		{ body: CardTaxRuleBody, response: t.Object({ id: t.String() }) },
	)
	.put(
		"/admin/card-tax-rules/:id",
		async ({ request, params, body }) => {
			await requireAdmin(request);
			return saveCardTaxRule(body, params.id);
		},
		{ body: CardTaxRuleBody, response: t.Object({ id: t.String() }) },
	)
	.patch(
		"/admin/card-tax-rules/:id",
		async ({ request, params, body }) => {
			await requireAdmin(request);
			return setCardTaxRuleActive(params.id, body.isActive);
		},
		{ body: t.Object({ isActive: t.Boolean() }), response: t.Object({ success: t.Boolean() }) },
	)
	.get(
		"/admin/access",
		async ({ request }) => {
			const id = await requireUserId(request);
			const user = await queryFirst(
				db.sql.public.user
					.select("role")
					.where((fields, functions) => functions.eq(fields.id, id))
					.limit(1)
					.build(),
			);
			return { role: user?.role ?? "USER" };
		},
		{ response: t.Object({ role: t.String() }) },
	)
	.post(
		"/admin/taxes",
		async ({ request, body }) => {
			await requireAdmin(request);
			return saveTax(body);
		},
		{ body: SaveTax, response: t.Object({ id: t.String() }) },
	)
	.put(
		"/admin/taxes/:id",
		async ({ request, params, body }) => {
			await requireAdmin(request);
			return saveTax(body, params.id);
		},
		{ body: SaveTax, response: t.Object({ id: t.String() }) },
	)
	.patch(
		"/admin/taxes/:id",
		async ({ request, params, body }) => {
			await requireAdmin(request);
			const rows = await queryRows(
				db.sql.public.taxDefinition
					.update({ isActive: body.isActive })
					.where((fields, functions) => functions.eq(fields.id, params.id))
					.returning("id")
					.build(),
			);
			if (!rows.length) throw new HttpException("Imposto não encontrado", 404);
			return { success: true };
		},
		{ body: t.Object({ isActive: t.Boolean() }), response: t.Object({ success: t.Boolean() }) },
	)
	.get(
		"/admin/users",
		async ({ request, query }) => {
			await requireAdmin(request);
			return listAdminUsers(
				{ limit: query.limit, role: query.role, search: query.search },
				query.cursor,
			);
		},
		{
			query: t.Object({
				cursor: t.Optional(t.String({ maxLength: 500 })),
				limit: t.Optional(t.Integer({ maximum: 100, minimum: 1 })),
				role: t.Optional(t.Union([t.Literal("USER"), t.Literal("ADMIN"), t.Literal("OWNER")])),
				search: t.Optional(t.String({ maxLength: 200 })),
			}),
			response: t.Object({
				hasMore: t.Boolean(),
				items: t.Array(
					t.Object({
						createdAt: t.String(),
						email: t.String(),
						emailVerified: t.Boolean(),
						id: t.String(),
						name: t.String(),
						role: t.String(),
					}),
				),
				nextCursor: t.Union([t.String(), t.Null()]),
			}),
		},
	)
	.post(
		"/admin/users/:id/promote",
		async ({ request, params }) => {
			await requireOwner(request);
			await setAdminUserRole(params.id, "ADMIN");
			return { success: true };
		},
		{ response: t.Object({ success: t.Boolean() }) },
	)
	.post(
		"/admin/users/:id/demote",
		async ({ request, params }) => {
			await requireOwner(request);
			await setAdminUserRole(params.id, "USER");
			return { success: true };
		},
		{ response: t.Object({ success: t.Boolean() }) },
	);
