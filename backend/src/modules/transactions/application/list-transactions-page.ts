import { transactionPageDates } from "@zaimu/finance/transaction-page-dates";
import { cashbackReversalsSql } from "~/modules/accounts/application/cashback-reversals-sql";
import { getAccountBalancesAtDates } from "~/modules/accounts/application/get-monetary-balances-at-dates";
import { dailyBalanceSummary } from "~/modules/accounts/domain/daily-balance-summary";
import { ownView, type ViewContext } from "~/modules/auth/view-context";
import {
	getCreditPurchaseSyncStatus,
	syncStatusPurchaseIds,
} from "~/modules/creditCards/domain/credit-purchase-sync-status";
import { ensureCurrencyRates } from "~/modules/currencies/infra/currency-exchange";
import { debtPersonNameExpression, debtPersonNameJoins } from "~/modules/debts/application/debt-person-name";
import { getDebtSplitReturns } from "~/modules/debts/application/debt-splits";
import {
	accessSql,
	accountIdScopeSql,
	accountScopeSql,
	linkedTwinHiddenSql,
	loanScopeSql,
	movementScopeSql,
	type ScopeParams,
} from "~/modules/sharing/application/shared-scope";
import { getTagsByEntity, tagEntityType } from "~/modules/tags/application/tag-assignments";
import { HttpException } from "~/shared/errors";
import { db, queryRaw, queryRawDecimal, queryRows } from "~/shared/infra/sql";

interface ListTransactionsPageInput {
	cursor?: string;
	endDate?: string;
	financialAccountId?: string;
	limit?: number;
	search?: string;
	source?: "CREDIT_CARD" | "FINANCIAL_ACCOUNT" | "LOAN";
	startDate?: string;
	tag?: string;
	type?: "EXPENSE" | "INCOME" | "REFUND" | "TRANSFER";
	visibility?: "hidden" | "visible";
}

export interface TransactionCursorPayload {
	createdAt: string;
	date: string;
	filterHash: string;
	id: string;
	sourceRank: number;
}

interface TransactionSummaryRow {
	[key: string]: unknown;
	access: "EDIT" | "OWNER" | "VIEW";
	amount: string;
	createdAt: Date;
	createdByName: null | string;
	/** Who created the entry; absent when unknown (bank sync, older rows), meaning its owner. */
	createdByUserId: null | string;
	cursorCreatedAt: string;
	cursorDate: string;
	creditCardId: null | string;
	creditCardName: null | string;
	creditCardStatementDate: Date | null;
	paymentCreditCardId: null | string;
	currentInstallment: number | null;
	date: Date;
	description: null | string;
	destinationAccountRewardsKind: null | string;
	destinationAccountType: null | string;
	destinationFinancialAccountId: null | string;
	destinationNetworkId: null | string;
	destinationName: null | string;
	counterpartAccountName: null | string;
	counterpartAccountType: null | string;
	counterpartFinancialAccountId: null | string;
	counterpartTransactionId: null | string;
	linkedByUserId: null | string;
	/** Who owes a store credit purchase, and how much of it. */
	loanDebtAmount: null | string;
	loanDebtPersonName: null | string;
	/** Associated person on the other side of a transfer registered without their account. */
	counterpartUserId: null | string;
	/** Side the owner still has to assign to an account. */
	awaitingAccountSide: null | string;
	counterpartOwnerId: null | string;
	counterpartOwnerImage: null | string;
	counterpartOwnerName: null | string;
	/** The editable sending row holding the debt of this receiving row. */
	debtSourceId: null | string;
	debtSourceAmount: null | string;
	/** The viewer's own share of a debt another user registered with them (see DebtEventPreference). */
	debtShareAccountId: null | string;
	debtShareAmount: null | string;
	debtShareEventId: null | string;
	debtShareMirror: boolean | null;
	debtShareOwnerId: null | string;
	debtShareOwnerName: null | string;
	debtShareSourceId: null | string;
	debtShareSourceType: "TRANSACTION" | "CREDIT_PURCHASE" | "LOAN" | null;
	debtShareTags: string[] | null;
	hasRefund: boolean;
	id: string;
	installmentAmount: null | number;
	installments: number | null;
	isHidden: boolean;
	isRefund: boolean;
	originAccountRewardsKind: null | string;
	originAccountType: null | string;
	originFinancialAccountId: null | string;
	originNetworkId: null | string;
	originName: null | string;
	ownerId: string;
	parentId: null | string;
	recurrenceId: null | string;
	refundOfPurchaseId: null | string;
	rewardKind: "CARD" | "DETACHED" | "LOAN" | "REVERSAL" | null;
	source: "CREDIT_CARD" | "FINANCIAL_ACCOUNT" | "LOAN";
	sourceName: null | string;
	sourceRank: number;
	statementId: null | string;
	storeName: null | string;
	time: null | string;
	type: "EXPENSE" | "INCOME" | "REFUND" | "TRANSFER";
}

export const transactionPageFilterHash = (
	input: ListTransactionsPageInput,
	userId?: string,
	view?: Pick<ViewContext, "includeShared" | "key">,
) =>
	new Bun.CryptoHasher("sha256")
		.update(
			JSON.stringify({
				endDate: input.endDate ?? null,
				financialAccountId: input.financialAccountId ?? null,
				search: input.search?.trim() ?? null,
				source: input.source ?? null,
				startDate: input.startDate ?? null,
				tag: input.tag ?? null,
				type: input.type ?? null,
				userId: userId ?? null,
				...(view?.includeShared ? { view: view.key } : {}),
				visibility: input.visibility ?? null,
			}),
		)
		.digest("hex");

export const encodeTransactionCursor = (cursor: TransactionCursorPayload) =>
	Buffer.from(JSON.stringify(cursor)).toString("base64url");

export const decodeTransactionCursor = (
	cursor: string | undefined,
	expectedFilterHash: string,
): TransactionCursorPayload | null => {
	if (!cursor) return null;
	try {
		const parsed = JSON.parse(
			Buffer.from(cursor, "base64url").toString("utf8"),
		) as TransactionCursorPayload;
		if (
			!parsed.id ||
			!parsed.date ||
			!parsed.createdAt ||
			!Number.isInteger(parsed.sourceRank) ||
			parsed.filterHash !== expectedFilterHash ||
			Number.isNaN(Date.parse(parsed.date)) ||
			Number.isNaN(Date.parse(parsed.createdAt))
		)
			throw new Error("invalid cursor");
		return parsed;
	} catch {
		throw new HttpException("Cursor inválido para estes filtros", 400);
	}
};

const scopeParams: ScopeParams = { actor: "$1", owners: "$15" };
const hiddenAccountName = "Conta não compartilhada";

/** Keeps `expression` only for accounts the view can see; other owners' accounts are masked. */
const maskedAccount = (
	view: ViewContext,
	alias: string,
	expression: string,
	hidden = `'${hiddenAccountName}'`,
) =>
	view.includeShared
		? `CASE WHEN ${alias}."id" IS NULL OR ${accountScopeSql(view, alias, scopeParams)} THEN ${expression} ELSE ${hidden} END`
		: expression;

/** CreditConsumption rows carry the purchase id; shared scope is evaluated on the purchase record. */
const purchaseScope = (view: ViewContext, alias: string) =>
	view.includeShared
		? `${alias}."purchaseId" IN (SELECT scoped_purchase."id" FROM "CreditPurchaseRecord" scoped_purchase WHERE ${movementScopeSql(view, "scoped_purchase", scopeParams, "CREDIT_PURCHASE")})`
		: movementScopeSql(view, alias, scopeParams, "CREDIT_PURCHASE");

/**
 * Loans that are purchases financed by a store: listed once, on the contracting date. Successor contracts
 * (renegotiation, portability) would repeat the purchase, and a disbursed loan is already a transaction.
 */
const loanPurchaseSql = (view: ViewContext, alias: string) =>
	`${loanScopeSql(view, alias, scopeParams)} AND NULLIF(btrim(${alias}."storeName"), '') IS NOT NULL
    AND ${alias}."contractBook"->>'predecessorLoanId' IS NULL
    AND ${alias}."contractBook"->>'disbursementTransactionId' IS NULL`;

/** SQL counterpart of `contractedLoanTerms`: totals of the schedule contracted before any payment changed it. */
const contractedLoanSql = `SELECT sum(row_total."total") AS "total", count(*)::smallint AS "installments",
      (array_agg(row_total."total" ORDER BY row_total."position"))[1] AS "installmentAmount"
    FROM (
      SELECT version."value", version."position",
        min(version."position") FILTER (WHERE version."value"->>'receiptId' IS NOT NULL) OVER () AS "paidPosition",
        count(*) OVER () AS "versions"
      FROM jsonb_array_elements(loan."contractBook"::jsonb->'versions') WITH ORDINALITY version("value", "position")
    ) versions
    CROSS JOIN LATERAL (
      SELECT installment."position",
        (installment."value"->>'principal')::numeric + (installment."value"->>'interest')::numeric + (installment."value"->>'charges')::numeric AS "total"
      FROM jsonb_array_elements(versions."value"->'schedule') WITH ORDINALITY installment("value", "position")
    ) row_total
    WHERE versions."position" = CASE
      WHEN jsonb_array_length(loan."contractBook"::jsonb->'receipts') = 0 THEN versions."versions"
      ELSE GREATEST(COALESCE(versions."paidPosition", 2) - 1, 1) END`;

/**
 * Person who owes the purchase. Renegotiation and portability move the debt to the live contract, while the
 * list keeps showing the first one, so the link is looked up along the chain of successors.
 */
const loanDebtSql = `WITH RECURSIVE chain AS (
      SELECT loan."debtPersonId", loan."debtEventId", loan."contractBook"->>'successorLoanId' AS "nextId", 1 AS "depth"
      UNION ALL
      SELECT successor."debtPersonId", successor."debtEventId", successor."contractBook"->>'successorLoanId', chain."depth" + 1
      FROM chain JOIN "Loan" successor ON successor."id" = chain."nextId" AND successor."userId" = loan."userId"
      WHERE chain."depth" < 100
    )
    SELECT ${debtPersonNameExpression("person")} AS "personName", COALESCE(event."amount", 0) AS "amount"
    FROM chain
    JOIN "DebtPerson" person ON person."id" = chain."debtPersonId"
    ${debtPersonNameJoins("person")}
    LEFT JOIN "DebtEvent" event ON event."id" = chain."debtEventId"
    ORDER BY chain."depth" DESC
    LIMIT 1`;

const mirrorDateSql = `COALESCE(mirror_event."date", mirror_src_tx."date", mirror_purchase."purchaseDate", mirror_loan."startDate")`;
const mirrorSourceTypeSql = `CASE WHEN mirror_src_tx."id" IS NOT NULL THEN 'TRANSACTION' WHEN mirror_purchase."id" IS NOT NULL THEN 'CREDIT_PURCHASE' ELSE 'LOAN' END`;

/**
 * Another user's transaction, purchase or loan that carries a debt event of an accepted connection the actor takes
 * part in. The viewer gets the record mirrored at their debt share without needing a data share; rows already in
 * the selected view (or owned by the viewer as the other side of a transfer) are not repeated.
 */
const mirrorSourceSql = (view: ViewContext, candidatesJoin: string) => `
  FROM "DebtConnection" mirror_conn
  JOIN "DebtEvent" mirror_event ON mirror_event."connectionId"=mirror_conn."id"
    AND mirror_event."deletedAt" IS NULL AND mirror_event."createdByUserId" <> $1 AND mirror_event."effect" <> 0
  ${candidatesJoin}
  JOIN "user" mirror_creator ON mirror_creator."id"=mirror_event."createdByUserId"
  LEFT JOIN "Contact" mirror_contact ON (mirror_contact."requesterId"=$1 AND mirror_contact."recipientId"=mirror_event."createdByUserId") OR (mirror_contact."requesterId"=mirror_event."createdByUserId" AND mirror_contact."recipientId"=$1)
  LEFT JOIN "DebtTransactionLink" mirror_tx_link ON mirror_tx_link."eventId"=mirror_event."id" AND mirror_tx_link."isCreator"=true AND mirror_tx_link."userId"=mirror_event."createdByUserId"
  LEFT JOIN "Transaction" mirror_src_tx ON mirror_src_tx."id"=mirror_tx_link."transactionId" AND mirror_src_tx."userId"=mirror_event."createdByUserId"
  LEFT JOIN "DebtPurchaseLink" mirror_pu_link ON mirror_pu_link."eventId"=mirror_event."id" AND mirror_pu_link."isCreator"=true AND mirror_pu_link."userId"=mirror_event."createdByUserId"
  LEFT JOIN "CreditEntryReference" mirror_pu_ref ON mirror_pu_ref."id"=mirror_pu_link."creditPurchaseId"
  LEFT JOIN "CreditRefundRecord" mirror_refund ON mirror_refund."id"=mirror_pu_ref."refundId"
  LEFT JOIN "CreditPurchaseRecord" mirror_purchase ON mirror_purchase."id"=COALESCE(mirror_pu_ref."purchaseId", mirror_refund."purchaseId", mirror_pu_ref."id") AND mirror_purchase."userId"=mirror_event."createdByUserId"
  LEFT JOIN "Loan" mirror_loan ON mirror_loan."debtEventId"=mirror_event."id" AND mirror_loan."userId"=mirror_event."createdByUserId"
  LEFT JOIN "DebtEventPreference" mirror_pref ON mirror_pref."eventId"=mirror_event."id" AND mirror_pref."userId"=$1
  LEFT JOIN "FinancialAccount" mirror_account ON mirror_account."id"=mirror_pref."financialAccountId" AND mirror_account."userId"=$1
  LEFT JOIN "FinancialInstitution" mirror_institution ON mirror_institution."id"=mirror_account."institutionId"`;

const mirrorWhereSql = (view: ViewContext) => `
  mirror_conn."status"='ACCEPTED' AND (mirror_conn."requesterId"=$1 OR mirror_conn."recipientId"=$1)
  AND (mirror_src_tx."id" IS NOT NULL OR mirror_purchase."id" IS NOT NULL OR mirror_loan."id" IS NOT NULL)
  AND NOT (mirror_src_tx."id" IS NOT NULL AND EXISTS (
    SELECT 1 FROM "Transaction" mirror_own WHERE mirror_own."userId"=$1 AND mirror_own."counterpartTransactionId"=mirror_src_tx."id"))
  AND NOT (mirror_src_tx."id" IS NOT NULL AND ${movementScopeSql(view, "mirror_src_tx", scopeParams, "TRANSACTION")})
  AND NOT (mirror_purchase."id" IS NOT NULL AND ${movementScopeSql(view, "mirror_purchase", scopeParams, "CREDIT_PURCHASE")})
  AND NOT (mirror_loan."id" IS NOT NULL AND ${loanScopeSql(view, "mirror_loan", scopeParams)})`;

const mirrorCandidatesSql = (view: ViewContext) => `
    UNION ALL
    SELECT mirror_event."id", ${mirrorDateSql} AS "date", mirror_event."createdAt", 4 AS "sourceRank"
    ${mirrorSourceSql(view, "")}
    WHERE ${mirrorWhereSql(view)}
    AND ($2::date IS NULL OR ${mirrorDateSql}>=$2) AND ($3::date IS NULL OR ${mirrorDateSql}<=$3)
    AND ($4::text IS NULL OR CASE WHEN -mirror_event."effect" > 0 THEN 'INCOME' ELSE 'EXPENSE' END=$4)
    AND ($6::text IS NULL OR mirror_pref."financialAccountId"=$6)
    AND ($7::text IS NULL OR $7='visible')`;

const buildListSql = (view: ViewContext, useCandidates: boolean) => {
	const originName = maskedAccount(
		view,
		"origin",
		`COALESCE(origin."name", origin."institutionAlias", origin_institution."name")`,
	);
	const destinationName = maskedAccount(
		view,
		"destination",
		`COALESCE(destination."name", destination."institutionAlias", destination_institution."name")`,
	);
	const paymentName = maskedAccount(
		view,
		"payment_account",
		`COALESCE(payment_account."name", payment_account."institutionAlias", payment_institution."name")`,
	);
	const purchaseAccountName = maskedAccount(
		view,
		"account",
		`COALESCE(account."name", institution."name", 'Cartão de crédito')`,
	);
	const rewardAccountName = maskedAccount(
		view,
		"reward_account",
		`COALESCE(reward_account."name", reward_account."institutionAlias", reward_institution."name")`,
	);
	const access = (alias: string, entity: string) =>
		view.includeShared ? accessSql(alias, entity, scopeParams) : `'OWNER'`;
	const nullable = (alias: string, expression: string) => maskedAccount(view, alias, expression, "NULL");
	/**
	 * The other side of a transfer between people usually lies outside the selected view (always, in the own view),
	 * so it follows what the actor may access instead: their own accounts and any account shared with them.
	 */
	const counterpartOnly = (expression: string) =>
		`CASE WHEN counterpart."userId" = ${scopeParams.actor} OR counterpart."id" IN (SELECT shared."accountId" FROM public.zaimu_shared_accounts(${scopeParams.actor}) shared) THEN ${expression} END`;
	const nicknameOf = (alias: string) =>
		`(SELECT account_nickname."nickname" FROM "SharedAccountNickname" account_nickname WHERE account_nickname."userId" = ${scopeParams.actor} AND account_nickname."financialAccountId" = ${alias}."id")`;
	/** The searching user's private nickname for the account, so rows are found by the name the list shows. */
	const nickname = (alias: string) => nullable(alias, nicknameOf(alias));
	return `
WITH combined AS (
  SELECT
    t."id", t."amount"::numeric AS "amount", t."currency", t."bookingCurrency", t."destinationAmount", t."destinationCurrency", t."conversionSource", t."originalAmount", t."fees", t."exchangeRate", t."bookingCurrency" AS "targetCurrency", t."date", t."time"::text AS "time",
    t."description", t."storeName", t."isHidden", t."type"::text AS "type",
    t."createdAt", creator."id" AS "createdByUserId", creator."name" AS "createdByName", t."userId" AS "ownerId", ${access("t", "Transaction")} AS "access",
    t."originFinancialAccountId", t."destinationFinancialAccountId",
    t."originNetworkId", t."destinationNetworkId",
    origin."type"::text AS "originAccountType", destination."type"::text AS "destinationAccountType",
    origin_rewards."kind"::text AS "originAccountRewardsKind",
    destination_rewards."kind"::text AS "destinationAccountRewardsKind",
    ${originName} AS "originName",
    ${destinationName} AS "destinationName",
    t."counterpartFinancialAccountId", t."counterpartTransactionId", t."linkedByUserId",
    ${counterpartOnly(`counterpart."type"::text`)} AS "counterpartAccountType",
    ${counterpartOnly(`COALESCE(counterpart."name", counterpart."institutionAlias", counterpart_institution."name")`)} AS "counterpartAccountName",
    t."counterpartUserId", t."awaitingAccountSide", COALESCE(counterpart."userId", t."counterpartUserId") AS "counterpartOwnerId",
    COALESCE(CASE WHEN contact_link."requesterId"=t."userId" THEN contact_link."requesterAlias" ELSE contact_link."recipientAlias" END, counterpart_owner."name") AS "counterpartOwnerName",
    counterpart_owner."image" AS "counterpartOwnerImage",
    t."recurrenceId", t."paymentCreditCardId",
    debt_source."id" AS "debtSourceId", debt_source."amount"::text AS "debtSourceAmount",
    NULL::text AS "loanDebtPersonName", NULL::text AS "loanDebtAmount",
    NULL::date AS "creditCardStatementDate",
    payment_card."id" AS "creditCardId",
    ${paymentName} AS "creditCardName",
    CASE WHEN t."type" <> 'TRANSFER'
      AND COALESCE(destination."type", origin."type") = 'CREDIT_CARD'
      AND t."recurrenceId" IS NULL
      THEN 'CREDIT_CARD' ELSE 'FINANCIAL_ACCOUNT' END AS "source",
    CASE WHEN t."type" = 'INCOME' THEN ${destinationName}
      ELSE ${originName} END AS "sourceName",
    NULL::boolean AS "isRefund",
    NULL::boolean AS "hasRefund", NULL::text AS "refundOfPurchaseId", NULL::smallint AS "currentInstallment",
    NULL::smallint AS "installments", NULL::numeric AS "installmentAmount", NULL::text AS "parentId",
    NULL::text AS "statementId", 0 AS "sourceRank",
    concat_ws(' ', t."amount"::text,
      concat('R$ ', translate(to_char(t."amount", 'FM999,999,999,990.00'), ',.', '.,')),
      to_char(t."date", 'DD/MM/YYYY'), to_char(t."date", 'YYYY-MM-DD'), t."time"::text,
      t."description", t."storeName",
      CASE t."type" WHEN 'INCOME' THEN 'Entrada' WHEN 'EXPENSE' THEN 'Saída'
        WHEN 'TRANSFER' THEN 'Transferência' ELSE 'Reembolso' END,
      CASE WHEN t."isHidden" THEN 'Oculta' ELSE 'Visível' END,
      ${nullable("origin", `origin."name"`)}, ${nullable("origin", `origin."institutionAlias"`)}, ${nullable("origin", `origin_institution."name"`)},
      ${nullable("destination", `destination."name"`)}, ${nullable("destination", `destination."institutionAlias"`)}, ${nullable("destination", `destination_institution."name"`)},
      ${nullable("payment_account", `payment_account."name"`)}, ${nullable("payment_account", `payment_account."institutionAlias"`)}, ${nullable("payment_account", `payment_institution."name"`)},
      ${nickname("origin")}, ${nickname("destination")}, ${nickname("payment_account")}, ${counterpartOnly(nicknameOf("counterpart"))},
      CASE WHEN t."counterpartUserId" IS NOT NULL THEN COALESCE(CASE WHEN contact_link."requesterId"=t."userId" THEN contact_link."requesterAlias" ELSE contact_link."recipientAlias" END, counterpart_owner."name") END,
      CASE WHEN debt_split."id" IS NOT NULL THEN 'Dívida' END,
      (SELECT string_agg(concat_ws(' ', ${debtPersonNameExpression("person")}, participant."description"), ' ')
       FROM "DebtSplitParticipant" participant
       JOIN "DebtPerson" person ON person."id" = participant."debtPersonId"
       ${debtPersonNameJoins("person")}
       WHERE participant."debtSplitId" = debt_split."id"),
      (SELECT string_agg(assignment."tag", ' ') FROM "TagAssignment" assignment
       WHERE assignment."entityType" = 'TRANSACTION' AND assignment."entityId" = t."id")) AS search_text,
    NULL::text AS "rewardKind",
    debt_reuse."eventId" AS "debtShareEventId",
    CASE WHEN debt_reuse."eventId" IS NOT NULL THEN false END AS "debtShareMirror",
    debt_reuse."ownerId" AS "debtShareOwnerId",
    debt_reuse."ownerName" AS "debtShareOwnerName",
    debt_reuse."sourceId" AS "debtShareSourceId",
    CASE WHEN debt_reuse."eventId" IS NOT NULL THEN 'TRANSACTION' END AS "debtShareSourceType",
    debt_reuse."amount" AS "debtShareAmount",
    NULL::text AS "debtShareAccountId",
    NULL::varchar[] AS "debtShareTags"
  FROM "Transaction" t
  LEFT JOIN "FinancialAccount" origin ON origin."id" = t."originFinancialAccountId"
  LEFT JOIN "FinancialInstitution" origin_institution ON origin_institution."id" = origin."institutionId"
  LEFT JOIN "RewardsAccount" origin_rewards ON origin_rewards."financialAccountId" = origin."id"
  LEFT JOIN "FinancialAccount" destination ON destination."id" = t."destinationFinancialAccountId"
  LEFT JOIN "FinancialInstitution" destination_institution ON destination_institution."id" = destination."institutionId"
  LEFT JOIN "RewardsAccount" destination_rewards ON destination_rewards."financialAccountId" = destination."id"
  LEFT JOIN "FinancialAccount" counterpart ON counterpart."id" = t."counterpartFinancialAccountId"
  LEFT JOIN "FinancialInstitution" counterpart_institution ON counterpart_institution."id" = counterpart."institutionId"
  LEFT JOIN "user" counterpart_owner ON counterpart_owner."id" = COALESCE(counterpart."userId", t."counterpartUserId")
  LEFT JOIN "Contact" contact_link ON (contact_link."requesterId"=t."userId" AND contact_link."recipientId"=COALESCE(counterpart."userId", t."counterpartUserId")) OR (contact_link."requesterId"=COALESCE(counterpart."userId", t."counterpartUserId") AND contact_link."recipientId"=t."userId")
  LEFT JOIN "user" creator ON creator."id" = t."createdByUserId"
  LEFT JOIN LATERAL (
    SELECT reuse_event."id" AS "eventId", abs(reuse_event."effect")::text AS "amount",
      reuse_event."createdByUserId" AS "ownerId",
      COALESCE(CASE WHEN reuse_contact."requesterId"=$1 THEN reuse_contact."requesterAlias" ELSE reuse_contact."recipientAlias" END, reuse_creator."name") AS "ownerName",
      reuse_src."id" AS "sourceId"
    FROM "DebtTransactionLink" reuse_link
    JOIN "DebtEvent" reuse_event ON reuse_event."id"=reuse_link."eventId" AND reuse_event."deletedAt" IS NULL
      AND reuse_event."createdByUserId" <> $1 AND reuse_event."effect" <> 0
    JOIN "DebtConnection" reuse_conn ON reuse_conn."id"=reuse_event."connectionId" AND reuse_conn."status"='ACCEPTED'
      AND (reuse_conn."requesterId"=$1 OR reuse_conn."recipientId"=$1)
    JOIN "Transaction" reuse_src ON reuse_src."id"=reuse_link."transactionId" AND reuse_src."userId"=reuse_event."createdByUserId"
    JOIN "user" reuse_creator ON reuse_creator."id"=reuse_event."createdByUserId"
    LEFT JOIN "Contact" reuse_contact ON (reuse_contact."requesterId"=$1 AND reuse_contact."recipientId"=reuse_event."createdByUserId") OR (reuse_contact."requesterId"=reuse_event."createdByUserId" AND reuse_contact."recipientId"=$1)
    WHERE t."userId"=$1 AND t."counterpartTransactionId" IS NOT NULL
      AND reuse_link."transactionId"=t."counterpartTransactionId" AND reuse_link."isCreator"=true AND reuse_link."userId"=reuse_event."createdByUserId"
    ORDER BY reuse_event."id"
    LIMIT 1
  ) debt_reuse ON true
  LEFT JOIN "CreditCard" payment_card ON payment_card."id" = t."paymentCreditCardId"
  LEFT JOIN "FinancialAccount" payment_account ON payment_account."id" = payment_card."financialAccountId"
  LEFT JOIN "FinancialInstitution" payment_institution ON payment_institution."id" = payment_account."institutionId"
  LEFT JOIN "Transaction" debt_source ON debt_source."id" = t."counterpartTransactionId" AND t."type" = 'TRANSFER'
    AND t."originFinancialAccountId" IS NULL
    AND NOT EXISTS (SELECT 1 FROM "DebtSplit" own_split WHERE own_split."transactionId" = t."id")
    AND ${accessSql("debt_source", "Transaction", scopeParams)} <> 'VIEW'
  LEFT JOIN "DebtSplit" debt_split ON debt_split."transactionId" = COALESCE(debt_source."id", t."id")
    AND debt_split."userId" = COALESCE(debt_source."userId", t."userId")
  WHERE ${movementScopeSql(view, "t", scopeParams, "TRANSACTION")}${linkedTwinHiddenSql(view, "t", scopeParams)}

  UNION ALL

  SELECT
    purchase."id", abs(purchase."totalAmount")::numeric AS "amount", purchase_record."currency", purchase_record."bookingCurrency", NULL::numeric AS "destinationAmount", NULL::text AS "destinationCurrency", NULL::text AS "conversionSource", purchase_record."originalAmount", purchase_record."fees", purchase_record."exchangeRate", card."currency" AS "targetCurrency", purchase."purchaseDate" AS "date",
    purchase."time"::text AS "time", purchase."description", purchase."storeName", false AS "isHidden",
    CASE WHEN purchase."isRefund" THEN 'REFUND' ELSE 'EXPENSE' END AS "type",
    purchase."createdAt", creator."id" AS "createdByUserId", creator."name" AS "createdByName", purchase."userId" AS "ownerId", ${access("purchase_record", "CreditPurchaseRecord")} AS "access",
    account."id" AS "originFinancialAccountId", NULL::text AS "destinationFinancialAccountId",
    NULL::text AS "originNetworkId", NULL::text AS "destinationNetworkId",
    'CREDIT_CARD' AS "originAccountType", NULL::text AS "destinationAccountType",
    NULL::text AS "originAccountRewardsKind", NULL::text AS "destinationAccountRewardsKind",
    ${purchaseAccountName} AS "originName",
    NULL::text AS "destinationName",
    NULL::text AS "counterpartFinancialAccountId", NULL::text AS "counterpartTransactionId", NULL::text AS "linkedByUserId", NULL::text AS "counterpartAccountType", NULL::text AS "counterpartAccountName", NULL::text AS "counterpartUserId", NULL::text AS "awaitingAccountSide", NULL::text AS "counterpartOwnerId",
    NULL::text AS "counterpartOwnerName", NULL::text AS "counterpartOwnerImage",
    purchase."recurrenceId", NULL::text AS "paymentCreditCardId",
    NULL::text AS "debtSourceId", NULL::text AS "debtSourceAmount",
    NULL::text AS "loanDebtPersonName", NULL::text AS "loanDebtAmount",
    statement."statementDate" AS "creditCardStatementDate", card."id" AS "creditCardId",
    ${purchaseAccountName} AS "creditCardName",
    'CREDIT_CARD' AS "source", ${purchaseAccountName} AS "sourceName",
    purchase."isRefund",
    EXISTS (SELECT 1 FROM "CreditRefundRecord" refund WHERE refund."purchaseId" = purchase."purchaseId" AND refund."deletedAt" IS NULL) AS "hasRefund",
    purchase."refundOfPurchaseId", purchase."currentInstallment", purchase."installments",
    purchase."installmentAmount", purchase."parentId", purchase."statementId", 1 AS "sourceRank",
    concat_ws(' ', purchase."totalAmount"::text,
      concat('R$ ', translate(to_char(abs(purchase."totalAmount"), 'FM999,999,999,990.00'), ',.', '.,')),
      to_char(purchase."purchaseDate", 'DD/MM/YYYY'), to_char(purchase."purchaseDate", 'YYYY-MM-DD'),
      purchase."time"::text, purchase."description", purchase."storeName",
      CASE WHEN purchase."isRefund" THEN 'Reembolso' ELSE 'Saída' END,
      ${nullable("account", `account."name"`)}, ${nullable("account", `account."institutionAlias"`)}, ${nullable("account", `institution."name"`)}, ${nickname("account")},
      CASE WHEN jsonb_typeof(purchase_record."fees"::jsonb) = 'array' THEN (SELECT string_agg(concat_ws(' ', fee->>'name', fee->>'amount'), ' ') FROM jsonb_array_elements(purchase_record."fees"::jsonb) fee) END,
      to_char(statement."statementDate", 'MM/YYYY'), purchase."installments"::text,
      CASE WHEN purchase."installments" IS NOT NULL THEN concat(purchase."installments", 'x') END,
      purchase."installmentAmount"::text,
      CASE WHEN debt_split."id" IS NOT NULL THEN 'Dívida' END,
      (SELECT string_agg(concat_ws(' ', ${debtPersonNameExpression("person")}, participant."description"), ' ')
       FROM "DebtSplitParticipant" participant
       JOIN "DebtPerson" person ON person."id" = participant."debtPersonId"
       ${debtPersonNameJoins("person")}
       WHERE participant."debtSplitId" = debt_split."id"),
      (SELECT string_agg(assignment."tag", ' ') FROM "TagAssignment" assignment
       WHERE assignment."entityType" = 'CREDIT_PURCHASE' AND assignment."entityId" = purchase."purchaseId")) AS search_text,
    NULL::text AS "rewardKind",
    NULL::text AS "debtShareEventId",
    NULL::boolean AS "debtShareMirror",
    NULL::text AS "debtShareOwnerId",
    NULL::text AS "debtShareOwnerName",
    NULL::text AS "debtShareSourceId",
    NULL::text AS "debtShareSourceType",
    NULL::text AS "debtShareAmount",
    NULL::text AS "debtShareAccountId",
    NULL::varchar[] AS "debtShareTags"
  FROM "CreditConsumption" purchase
  LEFT JOIN "CreditPurchaseRecord" purchase_record ON purchase_record."id"=purchase."purchaseId"
  LEFT JOIN "CreditRefundRecord" refund_record ON purchase."isRefund" AND refund_record."id"=purchase."id"
  LEFT JOIN "user" creator ON creator."id"=CASE WHEN purchase."isRefund" THEN refund_record."createdByUserId" ELSE purchase_record."createdByUserId" END
  LEFT JOIN "CreditCardStatement" statement ON statement."id" = purchase."statementId"
  JOIN "CreditCard" card ON card."id" = purchase."creditCardId"
  JOIN "FinancialAccount" account ON account."id" = card."financialAccountId"
  LEFT JOIN "FinancialInstitution" institution ON institution."id" = account."institutionId"
  LEFT JOIN "DebtSplit" debt_split ON debt_split."creditPurchaseId" = purchase."id" AND debt_split."userId" = purchase."userId"
  WHERE ${purchaseScope(view, "purchase")} AND purchase."currentInstallment" = 1

  UNION ALL

  SELECT
    loan."id", loan_total."amount", loan."currency", loan."currency" AS "bookingCurrency", NULL::numeric AS "destinationAmount", NULL::text AS "destinationCurrency", NULL::text AS "conversionSource", loan_total."amount" AS "originalAmount", NULL AS "fees", NULL AS "exchangeRate", loan."currency" AS "targetCurrency", loan."startDate" AS "date",
    loan."time"::text AS "time", loan."description", loan."storeName", false AS "isHidden",
    'EXPENSE' AS "type",
    loan."createdAt", NULL::text AS "createdByUserId", NULL::text AS "createdByName", loan."userId" AS "ownerId", ${access("loan", "Loan")} AS "access",
    NULL::text AS "originFinancialAccountId", NULL::text AS "destinationFinancialAccountId",
    NULL::text AS "originNetworkId", NULL::text AS "destinationNetworkId",
    NULL::text AS "originAccountType", NULL::text AS "destinationAccountType",
    NULL::text AS "originAccountRewardsKind", NULL::text AS "destinationAccountRewardsKind",
    loan."lender" AS "originName",
    NULL::text AS "destinationName",
    NULL::text AS "counterpartFinancialAccountId", NULL::text AS "counterpartTransactionId", NULL::text AS "linkedByUserId", NULL::text AS "counterpartAccountType", NULL::text AS "counterpartAccountName", NULL::text AS "counterpartUserId", NULL::text AS "awaitingAccountSide", NULL::text AS "counterpartOwnerId",
    NULL::text AS "counterpartOwnerName", NULL::text AS "counterpartOwnerImage",
    NULL::text AS "recurrenceId", NULL::text AS "paymentCreditCardId",
    NULL::text AS "debtSourceId", NULL::text AS "debtSourceAmount",
    loan_debt."personName" AS "loanDebtPersonName", loan_debt."amount"::text AS "loanDebtAmount",
    NULL::date AS "creditCardStatementDate", NULL::text AS "creditCardId",
    NULL::text AS "creditCardName",
    'LOAN' AS "source", loan."lender" AS "sourceName",
    NULL::boolean AS "isRefund", NULL::boolean AS "hasRefund",
    NULL::text AS "refundOfPurchaseId", NULL::smallint AS "currentInstallment", loan_total."installments",
    loan_total."installmentAmount", NULL::text AS "parentId", NULL::text AS "statementId", 2 AS "sourceRank",
    concat_ws(' ', loan_total."amount"::text,
      concat('R$ ', translate(to_char(loan_total."amount", 'FM999,999,999,990.00'), ',.', '.,')),
      to_char(loan."startDate", 'DD/MM/YYYY'), to_char(loan."startDate", 'YYYY-MM-DD'),
      loan."time"::text, loan."description", loan."storeName", loan."lender", 'Saída', 'Crédito da loja',
      concat(loan_total."installments", 'x'), loan_total."installmentAmount"::text,
      CASE WHEN loan_debt."personName" IS NOT NULL THEN concat('Dívida ', loan_debt."personName") END,
      (SELECT string_agg(assignment."tag", ' ') FROM "TagAssignment" assignment
       WHERE assignment."entityType" = 'LOAN' AND assignment."entityId" = loan."id")) AS search_text,
    NULL::text AS "rewardKind",
    NULL::text AS "debtShareEventId",
    NULL::boolean AS "debtShareMirror",
    NULL::text AS "debtShareOwnerId",
    NULL::text AS "debtShareOwnerName",
    NULL::text AS "debtShareSourceId",
    NULL::text AS "debtShareSourceType",
    NULL::text AS "debtShareAmount",
    NULL::text AS "debtShareAccountId",
    NULL::varchar[] AS "debtShareTags"
  FROM "Loan" loan
  LEFT JOIN LATERAL (${contractedLoanSql}) contracted ON loan."contractBook" IS NOT NULL
  CROSS JOIN LATERAL (
    SELECT COALESCE(contracted."total", loan."installmentAmount" * loan."totalInstallments")::numeric AS "amount",
      COALESCE(contracted."installmentAmount", loan."installmentAmount")::numeric AS "installmentAmount",
      COALESCE(contracted."installments", loan."totalInstallments")::smallint AS "installments"
  ) loan_total
  LEFT JOIN LATERAL (${loanDebtSql}) loan_debt ON true
  WHERE ${loanPurchaseSql(view, "loan")}

  UNION ALL

  SELECT
    ledger."id", ledger."amount", ledger."currency", ledger."currency" AS "bookingCurrency", NULL::numeric AS "destinationAmount", NULL::text AS "destinationCurrency", NULL::text AS "conversionSource", NULL::numeric AS "originalAmount", '[]'::json AS "fees", NULL::numeric AS "exchangeRate", ledger."currency" AS "targetCurrency", ledger."date",
    NULL::text AS "time", ledger."description", NULL::text AS "storeName", false AS "isHidden",
    ledger."type",
    ledger."createdAt", NULL::text AS "createdByUserId", NULL::text AS "createdByName", reward_account."userId" AS "ownerId", ${access("reward_account", "FinancialAccount")} AS "access",
    CASE WHEN ledger."type" = 'EXPENSE' THEN ledger."accountId" END AS "originFinancialAccountId",
    CASE WHEN ledger."type" = 'INCOME' THEN ledger."accountId" END AS "destinationFinancialAccountId",
    NULL::text AS "originNetworkId", NULL::text AS "destinationNetworkId",
    CASE WHEN ledger."type" = 'EXPENSE' THEN reward_account."type"::text END AS "originAccountType",
    CASE WHEN ledger."type" = 'INCOME' THEN reward_account."type"::text END AS "destinationAccountType",
    CASE WHEN ledger."type" = 'EXPENSE' THEN reward_kind."kind"::text END AS "originAccountRewardsKind",
    CASE WHEN ledger."type" = 'INCOME' THEN reward_kind."kind"::text END AS "destinationAccountRewardsKind",
    CASE WHEN ledger."type" = 'EXPENSE' THEN ${rewardAccountName} END AS "originName",
    CASE WHEN ledger."type" = 'INCOME' THEN ${rewardAccountName} END AS "destinationName",
    NULL::text AS "counterpartFinancialAccountId", NULL::text AS "counterpartTransactionId", NULL::text AS "linkedByUserId", NULL::text AS "counterpartAccountType", NULL::text AS "counterpartAccountName", NULL::text AS "counterpartUserId", NULL::text AS "awaitingAccountSide", NULL::text AS "counterpartOwnerId",
    NULL::text AS "counterpartOwnerName", NULL::text AS "counterpartOwnerImage",
    NULL::text AS "recurrenceId", NULL::text AS "paymentCreditCardId",
    NULL::text AS "debtSourceId", NULL::text AS "debtSourceAmount",
    NULL::text AS "loanDebtPersonName", NULL::text AS "loanDebtAmount",
    NULL::date AS "creditCardStatementDate", NULL::text AS "creditCardId",
    NULL::text AS "creditCardName",
    'FINANCIAL_ACCOUNT' AS "source", ${rewardAccountName} AS "sourceName",
    NULL::boolean AS "isRefund", NULL::boolean AS "hasRefund",
    NULL::text AS "refundOfPurchaseId", NULL::smallint AS "currentInstallment", NULL::smallint AS "installments",
    NULL::numeric AS "installmentAmount", NULL::text AS "parentId", NULL::text AS "statementId", 3 AS "sourceRank",
    concat_ws(' ', ledger."amount"::text,
      concat('R$ ', translate(to_char(ledger."amount", 'FM999,999,999,990.00'), ',.', '.,')),
      to_char(ledger."date", 'DD/MM/YYYY'), to_char(ledger."date", 'YYYY-MM-DD'),
      ledger."description", CASE ledger."type" WHEN 'INCOME' THEN 'Entrada' ELSE 'Saída' END, 'Visível',
      ${nullable("reward_account", `reward_account."name"`)}, ${nullable("reward_account", `reward_account."institutionAlias"`)}, ${nullable("reward_account", `reward_institution."name"`)},
      ${nickname("reward_account")}) AS search_text,
    ledger."rewardKind" AS "rewardKind",
    NULL::text AS "debtShareEventId",
    NULL::boolean AS "debtShareMirror",
    NULL::text AS "debtShareOwnerId",
    NULL::text AS "debtShareOwnerName",
    NULL::text AS "debtShareSourceId",
    NULL::text AS "debtShareSourceType",
    NULL::text AS "debtShareAmount",
    NULL::text AS "debtShareAccountId",
    NULL::varchar[] AS "debtShareTags"
  FROM (
    SELECT 'cashback:card:' || purchase."id" AS "id", purchase."cashbackAmount"::numeric AS "amount",
      COALESCE(purchase."cashbackCurrency", reward."assetCode", 'BRL') AS "currency",
      purchase."purchaseDate" AS "date", purchase."createdAt" AS "createdAt", 'INCOME' AS "type", 'CARD' AS "rewardKind",
      'Cashback - ' || COALESCE(NULLIF(btrim(purchase."storeName"), ''), NULLIF(btrim(purchase."description"), ''), 'compra') AS "description",
      purchase."cashbackAccountId" AS "accountId"
    FROM "CreditPurchaseRecord" purchase
    LEFT JOIN "RewardsAccount" reward ON reward."financialAccountId" = purchase."cashbackAccountId"
    WHERE purchase."cashbackAccountId" IS NOT NULL AND purchase."cashbackAmount" > 0
      AND ${accountIdScopeSql(view, 'purchase."cashbackAccountId"', scopeParams)}

    UNION ALL

    SELECT 'cashback:reversal:' || reversal."refundId", abs(reversal.amount)::numeric,
      reversal."assetCode",
      reversal."date", reversal."createdAt", 'EXPENSE', 'REVERSAL',
      'Estorno de cashback - ' || COALESCE(NULLIF(btrim(purchase."storeName"), ''), NULLIF(btrim(purchase."description"), ''), 'compra'),
      reversal."cashbackAccountId"
    FROM (${cashbackReversalsSql}) reversal
    JOIN "CreditPurchaseRecord" purchase ON purchase."id" = reversal."purchaseId"
    WHERE reversal.amount < 0
      AND ${accountIdScopeSql(view, 'reversal."cashbackAccountId"', scopeParams)}

    UNION ALL

    SELECT 'cashback:loan:' || loan."id", loan."cashbackAmount"::numeric,
      COALESCE(loan."cashbackCurrency", reward."assetCode", 'BRL'),
      loan."startDate", loan."createdAt", 'INCOME', 'LOAN',
      'Cashback - ' || COALESCE(NULLIF(btrim(loan."storeName"), ''), NULLIF(btrim(loan."description"), ''), loan."lender"),
      loan."cashbackAccountId"
    FROM "Loan" loan
    LEFT JOIN "RewardsAccount" reward ON reward."financialAccountId" = loan."cashbackAccountId"
    WHERE loan."cashbackAccountId" IS NOT NULL AND loan."cashbackAmount" > 0
      AND ${accountIdScopeSql(view, 'loan."cashbackAccountId"', scopeParams)}

    UNION ALL

    SELECT 'cashback:detached:' || credit."id", abs(credit."amount")::numeric,
      credit."assetCode",
      credit."date", credit."createdAt",
      CASE WHEN credit."amount" < 0 THEN 'EXPENSE' ELSE 'INCOME' END, 'DETACHED',
      CASE WHEN credit."amount" < 0 THEN 'Estorno de cashback' ELSE 'Cashback' END,
      credit."financialAccountId"
    FROM "DetachedRewardCredit" credit
    WHERE credit."amount" <> 0
      AND ${accountIdScopeSql(view, 'credit."financialAccountId"', scopeParams)}
  ) ledger
  JOIN "FinancialAccount" reward_account ON reward_account."id" = ledger."accountId"
  LEFT JOIN "FinancialInstitution" reward_institution ON reward_institution."id" = reward_account."institutionId"
  LEFT JOIN "RewardsAccount" reward_kind ON reward_kind."financialAccountId" = reward_account."id"
  WHERE ${accountScopeSql(view, "reward_account", scopeParams)}

  UNION ALL

  SELECT
    mirror_event."id", abs(mirror_event."effect")::numeric AS "amount", mirror_event."currency", mirror_event."currency" AS "bookingCurrency",
    NULL::numeric AS "destinationAmount", NULL::text AS "destinationCurrency", NULL::text AS "conversionSource",
    abs(mirror_event."effect") AS "originalAmount", '[]'::json AS "fees", NULL::numeric AS "exchangeRate",
    mirror_event."currency" AS "targetCurrency", ${mirrorDateSql} AS "date",
    CASE WHEN mirror_src_tx."id" IS NOT NULL THEN mirror_src_tx."time"::text
      WHEN mirror_purchase."id" IS NOT NULL THEN mirror_purchase."time"::text
      ELSE mirror_loan."time"::text END AS "time",
    COALESCE(NULLIF(btrim(mirror_event."description"), ''),
      CASE WHEN mirror_src_tx."id" IS NOT NULL THEN COALESCE(mirror_src_tx."description", mirror_src_tx."storeName")
        WHEN mirror_purchase."id" IS NOT NULL THEN COALESCE(mirror_purchase."description", mirror_purchase."storeName", 'Compra')
        ELSE COALESCE(mirror_loan."description", mirror_loan."storeName", 'Empréstimo') END) AS "description",
    NULL::text AS "storeName", false AS "isHidden",
    CASE WHEN -mirror_event."effect" > 0 THEN 'INCOME' ELSE 'EXPENSE' END AS "type",
    mirror_event."createdAt", mirror_event."createdByUserId", mirror_creator."name" AS "createdByName",
    $1 AS "ownerId", 'OWNER' AS "access",
    CASE WHEN -mirror_event."effect" < 0 THEN mirror_account."id" END AS "originFinancialAccountId",
    CASE WHEN -mirror_event."effect" > 0 THEN mirror_account."id" END AS "destinationFinancialAccountId",
    NULL::text AS "originNetworkId", NULL::text AS "destinationNetworkId",
    CASE WHEN -mirror_event."effect" < 0 THEN mirror_account."type"::text END AS "originAccountType",
    CASE WHEN -mirror_event."effect" > 0 THEN mirror_account."type"::text END AS "destinationAccountType",
    NULL::text AS "originAccountRewardsKind", NULL::text AS "destinationAccountRewardsKind",
    CASE WHEN -mirror_event."effect" < 0 THEN COALESCE(mirror_account."name", mirror_account."institutionAlias", mirror_institution."name") END AS "originName",
    CASE WHEN -mirror_event."effect" > 0 THEN COALESCE(mirror_account."name", mirror_account."institutionAlias", mirror_institution."name") END AS "destinationName",
    NULL::text AS "counterpartFinancialAccountId", NULL::text AS "counterpartTransactionId", NULL::text AS "linkedByUserId",
    NULL::text AS "counterpartAccountType", NULL::text AS "counterpartAccountName",
    NULL::text AS "counterpartUserId", NULL::text AS "awaitingAccountSide",
    mirror_event."createdByUserId" AS "counterpartOwnerId",
    COALESCE(CASE WHEN mirror_contact."requesterId"=$1 THEN mirror_contact."requesterAlias" ELSE mirror_contact."recipientAlias" END, mirror_creator."name") AS "counterpartOwnerName",
    mirror_creator."image" AS "counterpartOwnerImage",
    NULL::text AS "recurrenceId", NULL::text AS "paymentCreditCardId",
    NULL::text AS "debtSourceId", NULL::text AS "debtSourceAmount",
    NULL::text AS "loanDebtPersonName", NULL::text AS "loanDebtAmount",
    NULL::date AS "creditCardStatementDate", NULL::text AS "creditCardId", NULL::text AS "creditCardName",
    CASE WHEN mirror_purchase."id" IS NOT NULL THEN 'CREDIT_CARD' WHEN mirror_loan."id" IS NOT NULL THEN 'LOAN' ELSE 'FINANCIAL_ACCOUNT' END AS "source",
    NULL::text AS "sourceName",
    NULL::boolean AS "isRefund", NULL::boolean AS "hasRefund",
    NULL::text AS "refundOfPurchaseId", NULL::smallint AS "currentInstallment", NULL::smallint AS "installments",
    NULL::numeric AS "installmentAmount", NULL::text AS "parentId", NULL::text AS "statementId", 4 AS "sourceRank",
    concat_ws(' ', abs(mirror_event."effect")::text,
      concat('R$ ', translate(to_char(abs(mirror_event."effect"), 'FM999,999,999,990.00'), ',.', '.,')),
      to_char(${mirrorDateSql}, 'DD/MM/YYYY'), to_char(${mirrorDateSql}, 'YYYY-MM-DD'),
      mirror_event."description", mirror_creator."name",
      COALESCE(CASE WHEN mirror_contact."requesterId"=$1 THEN mirror_contact."requesterAlias" ELSE mirror_contact."recipientAlias" END, ''),
      CASE WHEN -mirror_event."effect" > 0 THEN 'Entrada' ELSE 'Saída' END,
      'Dívida',
      CASE WHEN mirror_src_tx."id" IS NOT NULL THEN 'Transação' WHEN mirror_purchase."id" IS NOT NULL THEN 'Compra' ELSE 'Empréstimo' END,
      mirror_account."name", mirror_account."institutionAlias", mirror_institution."name",
      array_to_string(mirror_pref."tags", ' ')) AS search_text,
    NULL::text AS "rewardKind",
    mirror_event."id" AS "debtShareEventId",
    true AS "debtShareMirror",
    mirror_event."createdByUserId" AS "debtShareOwnerId",
    COALESCE(CASE WHEN mirror_contact."requesterId"=$1 THEN mirror_contact."requesterAlias" ELSE mirror_contact."recipientAlias" END, mirror_creator."name") AS "debtShareOwnerName",
    COALESCE(mirror_src_tx."id", mirror_purchase."id", mirror_loan."id") AS "debtShareSourceId",
    ${mirrorSourceTypeSql} AS "debtShareSourceType",
    abs(mirror_event."effect")::text AS "debtShareAmount",
    mirror_pref."financialAccountId" AS "debtShareAccountId",
    mirror_pref."tags" AS "debtShareTags"
  ${mirrorSourceSql(
		view,
		useCandidates
			? 'JOIN candidates mirror_candidate ON mirror_candidate."id"=mirror_event."id" AND mirror_candidate."sourceRank"=4'
			: "",
  )}
  WHERE ${mirrorWhereSql(view)}
)
-- Preserve the database's timestamp without time zone for the next page boundary.
SELECT combined.*, to_char("date", 'YYYY-MM-DD') AS "cursorDate",
  to_char("createdAt", 'YYYY-MM-DD HH24:MI:SS.MS') AS "cursorCreatedAt"
FROM combined
WHERE ($2::date IS NULL OR "date" >= $2::date)
  AND ($3::date IS NULL OR "date" <= $3::date)
  AND ($4::text IS NULL OR "type" = $4::text)
  AND ($5::text IS NULL OR (combined."sourceRank" = 4 AND $5::text = ANY(COALESCE(combined."debtShareTags", ARRAY[]::varchar[])))
    OR (combined."sourceRank" <> 4 AND EXISTS (
    SELECT 1 FROM "TagAssignment" assignment
    WHERE assignment."entityId" = CASE WHEN combined."sourceRank" IN (0,2) THEN combined."id" ELSE COALESCE((SELECT "purchaseId" FROM "CreditEntryReference" WHERE "id"=combined."id"),combined."id") END AND assignment."tag" = $5::text
      AND assignment."entityType" = CASE combined."sourceRank" WHEN 0 THEN 'TRANSACTION' WHEN 1 THEN 'CREDIT_PURCHASE' ELSE 'LOAN' END
  )))
  AND ($6::text IS NULL OR "originFinancialAccountId" = $6::text OR "destinationFinancialAccountId" = $6::text)
  AND ($7::text IS NULL OR ($7::text = 'hidden' AND "isHidden") OR ($7::text = 'visible' AND NOT "isHidden"))
  AND ($8::text IS NULL OR "source" = $8::text)
  AND ($9::text IS NULL OR public.normalize_search(search_text) LIKE '%' || public.normalize_search($9::text) || '%')
  AND ($10::date IS NULL OR ("date", "createdAt", "sourceRank", "id") < ($10::date, $11::timestamp, $12::integer, $13::text))
ORDER BY "date" DESC, "createdAt" DESC, "sourceRank" DESC, "id" DESC
LIMIT $14`;
};

/**
 * Rows mix transaction and credit-purchase columns, so most optional keys are NULL on any given row.
 * The client reads every optional field through `??`/truthiness (local rows already omit them), hence null
 * placeholders are not serialized.
 */
const omitNullish = <Row extends Record<string, unknown>>(row: Row) =>
	Object.fromEntries(
		Object.entries(row).filter(([, value]) => value !== null && value !== undefined),
	) as Row;

/** Items per calendar day, keeping page order; replaces one full scan of the page per day. */
export const groupItemsByDate = <Item extends { date: Date }>(items: readonly Item[]) => {
	const byDate = new Map<string, Item[]>();
	for (const item of items) {
		const key = item.date.toISOString().slice(0, 10);
		const group = byDate.get(key);
		if (group) group.push(item);
		else byDate.set(key, [item]);
	}
	return byDate;
};

export async function listTransactionsPage(
	userId: string,
	input: ListTransactionsPageInput,
	view: ViewContext = ownView(userId),
) {
	const limit = Math.min(input.limit ?? 50, 100);
	const currentFilterHash = transactionPageFilterHash(input, userId, view);
	const useCandidates = !input.search?.trim() && !input.tag && !input.source;
	const listSql = buildListSql(view, useCandidates);
	const cursor = decodeTransactionCursor(input.cursor, currentFilterHash);
	// rc22's public SQL builder supports lateral joins, but exposes no UNION ALL API.
	// Keep one combined query so both sources share stable keyset ordering and limit.
	let sql = input.search?.trim()
		? listSql
		: listSql.replace(/ {4}concat_ws\(' ',[\s\S]*?\) AS search_text/g, "NULL::text AS search_text");
	if (useCandidates) {
		const candidates = `WITH candidates AS MATERIALIZED (
			SELECT * FROM (
				SELECT t."id", t."date", t."createdAt", 0 AS "sourceRank"
				FROM "Transaction" t WHERE ${movementScopeSql(view, "t", scopeParams, "TRANSACTION")}${linkedTwinHiddenSql(view, "t", scopeParams)}
				AND ($2::date IS NULL OR t."date">=$2) AND ($3::date IS NULL OR t."date"<=$3)
				AND ($4::text IS NULL OR t."type"::text=$4)
				AND ($6::text IS NULL OR t."originFinancialAccountId"=$6 OR t."destinationFinancialAccountId"=$6)
				AND ($7::text IS NULL OR t."isHidden"=($7='hidden'))
				UNION ALL
				SELECT p."id", p."purchaseDate", p."createdAt", 1
				FROM "CreditConsumption" p JOIN "CreditCard" c ON c."id"=p."creditCardId"
				WHERE ${purchaseScope(view, "p")} AND p."currentInstallment"=1
				AND ($2::date IS NULL OR p."purchaseDate">=$2) AND ($3::date IS NULL OR p."purchaseDate"<=$3)
				AND ($4::text IS NULL OR CASE WHEN p."isRefund" THEN 'REFUND' ELSE 'EXPENSE' END=$4)
				AND ($6::text IS NULL OR c."financialAccountId"=$6)
				AND ($7::text IS NULL OR $7='visible')
				UNION ALL
				SELECT l."id", l."startDate", l."createdAt", 2
				FROM "Loan" l
				WHERE ${loanPurchaseSql(view, "l")}
				AND ($2::date IS NULL OR l."startDate">=$2) AND ($3::date IS NULL OR l."startDate"<=$3)
				AND ($4::text IS NULL OR $4='EXPENSE') AND $6::text IS NULL
				AND ($7::text IS NULL OR $7='visible')${mirrorCandidatesSql(view)}
			) entries
			WHERE ($10::date IS NULL OR ("date", "createdAt", "sourceRank", "id") < ($10::date, $11::timestamp, $12::integer, $13::text))
			ORDER BY "date" DESC, "createdAt" DESC, "sourceRank" DESC, "id" DESC LIMIT $14
		), combined AS (`;
		sql = sql
			.replace("WITH combined AS (", candidates)
			.replace(
				'FROM "Transaction" t\n',
				'FROM "Transaction" t JOIN candidates candidate ON candidate."id"=t."id" AND candidate."sourceRank"=0\n',
			)
			.replace(
				'FROM "CreditConsumption" purchase\n',
				'FROM "CreditConsumption" purchase JOIN candidates candidate ON candidate."id"=purchase."id" AND candidate."sourceRank"=1\n',
			)
			.replace(
				'FROM "Loan" loan\n',
				'FROM "Loan" loan JOIN candidates candidate ON candidate."id"=loan."id" AND candidate."sourceRank"=2\n',
			);
	}
	const rows = await queryRawDecimal<TransactionSummaryRow>(sql, [
		userId,
		input.startDate ?? null,
		input.endDate ?? null,
		input.type ?? null,
		input.tag ?? null,
		input.financialAccountId ?? null,
		input.visibility ?? null,
		input.source ?? null,
		input.search?.trim() || null,
		cursor?.date ?? null,
		cursor?.createdAt ?? null,
		cursor?.sourceRank ?? null,
		cursor?.id ?? null,
		limit + 1,
		view.ownerIds,
	]);
	const hasMore = rows.length > limit;
	const page = rows.slice(0, limit);
	if (page.length === 0 && transactionPageDates([], input).length === 0)
		return { days: [], hasMore: false, nextCursor: null };
	const dates = transactionPageDates(
		page.map(row => row.date.toISOString().slice(0, 10)),
		input,
	);
	const transactionIds = page.filter(row => row.sourceRank === 0).map(row => row.id);
	const purchaseIds = page.filter(row => row.sourceRank === 1).map(row => row.id);
	const loanIds = page.filter(row => row.sourceRank === 2).map(row => row.id);
	// None of these reads depends on another: run them together, including the per-day balances.
	const [
		transactionTags,
		purchaseTags,
		loanTags,
		externalReferences,
		purchaseInstallments,
		transactionDebtSplits,
		purchaseDebtSplits,
		detachedRows,
		accountBalances,
	] = await Promise.all([
		getTagsByEntity(tagEntityType.transaction, transactionIds),
		getTagsByEntity(tagEntityType.creditPurchase, purchaseIds),
		getTagsByEntity(tagEntityType.loan, loanIds),
		transactionIds.length
			? queryRows(
					db.sql.public.TransactionExternalReference.select("transactionId", "externalId")
						.where((fields, functions) => functions.in(fields.transactionId, transactionIds))
						.build(),
				)
			: [],
		// CreditEntry is a compatibility UNION view absent from the rc22 contract namespace.
		// Preserve its cancellation/refund semantics rather than querying only installment rows.
		queryRaw<{
			id: string;
			parentId: string | null;
			hasImportedAmount: boolean;
			installments: number;
			statementDate: Date;
		}>(
			`SELECT p."id",p."parentId",p."hasImportedAmount",p."installments",s."statementDate" FROM "CreditEntry" p JOIN "CreditCardStatement" s ON s."id"=p."statementId" WHERE p."purchaseId"=ANY($1)`,
			[syncStatusPurchaseIds(page.filter(row => row.sourceRank === 1))],
		),
		getDebtSplitReturns(
			"transactionId",
			page
				.filter(row => row.sourceRank === 0)
				.map(row => ({
					amount: Number(row.debtSourceAmount ?? row.amount),
					id: row.debtSourceId ?? row.id,
				})),
		),
		getDebtSplitReturns(
			"creditPurchaseId",
			page.filter(row => row.sourceRank === 1).map(row => ({ amount: Number(row.amount), id: row.id })),
		),
		transactionIds.length
			? queryRows(
					db.sql.public.DetachedFinancialRecord.select("entityId", "kind")
						.where((fields, functions) =>
							functions.and(
								functions.eq(fields.entityType, "Transaction"),
								functions.in(fields.entityId, transactionIds),
								functions.in(fields.userId, view.ownerIds),
							),
						)
						.build(),
				)
			: [],
		getAccountBalancesAtDates(
			userId,
			dates.map(date => new Date(`${date}T12:00:00`)),
		),
		// One ensure per distinct day and currency pair, not per row.
		Promise.all(
			[
				...new Map(
					page
						.filter(
							row => row.currency && row.targetCurrency && row.currency !== row.targetCurrency,
						)
						.map(row => [
							`${row.date.toISOString().slice(0, 10)}:${row.currency}:${row.targetCurrency}`,
							row,
						]),
				).values(),
			].map(row => ensureCurrencyRates(row.date, String(row.currency), String(row.targetCurrency))),
		),
	]);
	const detachedKinds = new Map(detachedRows.map(row => [row.entityId, row.kind]));
	const externalIds = new Map<string, string[]>();
	for (const reference of externalReferences)
		externalIds.set(reference.transactionId, [
			...(externalIds.get(reference.transactionId) ?? []),
			reference.externalId,
		]);
	const purchaseSyncStatus = getCreditPurchaseSyncStatus(purchaseInstallments);
	const items = page.map(
		({
			sourceRank,
			cursorCreatedAt: _cursorCreatedAt,
			cursorDate: _cursorDate,
			search_text: _searchText,
			targetCurrency: _targetCurrency,
			debtShareAccountId,
			debtShareAmount,
			debtShareEventId,
			debtShareMirror,
			debtShareOwnerId,
			debtShareOwnerName,
			debtShareSourceId,
			debtShareSourceType,
			debtShareTags,
			debtSourceId,
			debtSourceAmount: _debtSourceAmount,
			loanDebtAmount,
			loanDebtPersonName,
			...row
		}) => {
			const mirrorTags = (debtShareTags ?? []).toSorted((left, right) =>
				left < right ? -1 : left > right ? 1 : 0,
			);
			const tags = debtShareMirror
				? mirrorTags
				: ([transactionTags, purchaseTags, loanTags][sourceRank]?.get(row.id) ?? []);
			const references = externalIds.get(row.id) ?? [];
			const debtShare = debtShareEventId
				? omitNullish({
						accountId: debtShareAccountId,
						amount: Number(debtShareAmount ?? 0),
						eventId: debtShareEventId,
						mirror: Boolean(debtShareMirror),
						ownerId: debtShareOwnerId,
						ownerName: debtShareOwnerName,
						sourceId: debtShareSourceId,
						sourceType: debtShareSourceType,
						...(debtShareMirror ? { tags: mirrorTags } : {}),
					})
				: null;
			return omitNullish({
				...row,
				...(detachedKinds.has(row.id) ? { detachedKind: detachedKinds.get(row.id) } : {}),
				...(sourceRank === 1 ? purchaseSyncStatus.get(row.id) : {}),
				...(debtShare ? { debtShare } : {}),
				debtSplitSummary: (() => {
					if (loanDebtPersonName)
						return {
							ownerAmount: 0,
							participants: [
								{ amount: Number(loanDebtAmount), debtPersonName: loanDebtPersonName },
							],
						};
					const split = (sourceRank === 0 ? transactionDebtSplits : purchaseDebtSplits).get(
						debtSourceId ?? row.id,
					);
					if (split)
						return {
							ownerAmount: split.ownerAmount,
							participants: split.participants.map(participant => ({
								amount: participant.amount,
								debtPersonName: participant.debtPersonName,
							})),
						};
					return debtShare
						? {
								ownerAmount: 0,
								participants: [
									{ amount: debtShare.amount, debtPersonName: debtShare.ownerName },
								],
							}
						: null;
				})(),
				isSynced: sourceRank === 0 ? references.length > 0 : purchaseSyncStatus.get(row.id)?.isSynced,
				tags,
			});
		},
	);
	const itemsByDate = groupItemsByDate(items);
	const last = page.at(-1);
	return {
		days: dates.map(date => ({
			date,
			...dailyBalanceSummary(accountBalances, date),
			transactions: itemsByDate.get(date) ?? [],
		})),
		hasMore,
		nextCursor:
			hasMore && last
				? encodeTransactionCursor({
						createdAt: last.cursorCreatedAt,
						date: last.cursorDate,
						filterHash: currentFilterHash,
						id: last.id,
						sourceRank: last.sourceRank,
					})
				: null,
	};
}
