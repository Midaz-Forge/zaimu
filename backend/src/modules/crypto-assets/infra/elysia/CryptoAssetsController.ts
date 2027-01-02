import Elysia, { t } from "elysia";
import { requireUserId } from "~/modules/auth";
import { requireAdmin } from "~/modules/taxes/admin-access";
import {
	listCryptoAssetReviewProposals,
	reviewCryptoAssetProposal,
} from "../../application/crypto-asset-proposals";
import {
	deleteCryptoAssetQuote,
	listCryptoAssetQuotes,
	saveCryptoAssetQuote,
} from "../../application/crypto-asset-quotes";
import { createCryptoAsset, listCryptoAssets, updateCryptoAsset } from "../../application/crypto-assets";
import {
	CreateCryptoAssetBody,
	CryptoAssetCode,
	CryptoAssetQuoteBody,
	CryptoAssetQuoteDate,
	CryptoAssetQuoteReturn,
	CryptoAssetReturn,
	CryptoAssetReviewProposalReturn,
	CryptoAssetReviewResultReturn,
	ReviewCryptoAssetProposalBody,
	UpdateCryptoAssetBody,
} from "../dto/crypto-asset";

const params = t.Object({ code: CryptoAssetCode });
const proposalParams = t.Object({ id: t.String({ maxLength: 36, minLength: 1 }) });
const quoteParams = t.Object({ code: CryptoAssetCode, date: CryptoAssetQuoteDate });

export const CryptoAssetsController = new Elysia({ prefix: "/crypto-assets" })
	.get("/", async ({ request }) => listCryptoAssets(await requireUserId(request)), {
		detail: { operationId: "getCryptoAssets", tags: ["CryptoAssets"] },
		response: t.Array(CryptoAssetReturn),
	})
	.get(
		"/review/proposals",
		async ({ request }) => {
			await requireAdmin(request);
			return listCryptoAssetReviewProposals();
		},
		{
			detail: { operationId: "getCryptoAssetsReviewProposals", tags: ["CryptoAssets"] },
			response: t.Array(CryptoAssetReviewProposalReturn),
		},
	)
	.post(
		"/review/proposals/:id",
		async ({ request, params: { id }, body }) =>
			reviewCryptoAssetProposal(await requireAdmin(request), id, body.action, body.reason),
		{
			body: ReviewCryptoAssetProposalBody,
			detail: { operationId: "postCryptoAssetsReviewProposalsById", tags: ["CryptoAssets"] },
			params: proposalParams,
			response: CryptoAssetReviewResultReturn,
		},
	)
	.post(
		"/",
		async ({ request, body }) => {
			await requireAdmin(request);
			return createCryptoAsset(body);
		},
		{
			body: CreateCryptoAssetBody,
			detail: { operationId: "postCryptoAssets", tags: ["CryptoAssets"] },
			response: CryptoAssetReturn,
		},
	)
	.patch(
		"/:code",
		async ({ request, params: { code }, body }) => {
			await requireAdmin(request);
			return updateCryptoAsset(code, body);
		},
		{
			body: UpdateCryptoAssetBody,
			detail: { operationId: "patchCryptoAssetsByCode", tags: ["CryptoAssets"] },
			params,
			response: CryptoAssetReturn,
		},
	)
	.get(
		"/:code/quotes",
		async ({ request, params: { code } }) => {
			await requireAdmin(request);
			return listCryptoAssetQuotes(code);
		},
		{
			detail: { operationId: "getCryptoAssetsByCodeQuotes", tags: ["CryptoAssets"] },
			params,
			response: t.Array(CryptoAssetQuoteReturn),
		},
	)
	.put(
		"/:code/quotes/:date",
		async ({ request, params: { code, date }, body }) => {
			await requireAdmin(request);
			return saveCryptoAssetQuote(code, date, body);
		},
		{
			body: CryptoAssetQuoteBody,
			detail: { operationId: "putCryptoAssetsByCodeQuotesByDate", tags: ["CryptoAssets"] },
			params: quoteParams,
			response: CryptoAssetQuoteReturn,
		},
	)
	.delete(
		"/:code/quotes/:date",
		async ({ request, params: { code, date } }) => {
			await requireAdmin(request);
			return deleteCryptoAssetQuote(code, date);
		},
		{
			detail: { operationId: "deleteCryptoAssetsByCodeQuotesByDate", tags: ["CryptoAssets"] },
			params: quoteParams,
			response: t.Object({ date: t.String() }),
		},
	);
