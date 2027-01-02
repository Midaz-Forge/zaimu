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
	deleteCryptoNetworkAssetQuote,
	listCryptoNetworkAssetQuotes,
	saveCryptoNetworkAssetQuote,
} from "../../application/crypto-network-quotes";
import {
	CreateCryptoAssetBody,
	CryptoAssetCode,
	CryptoAssetQuoteBody,
	CryptoAssetQuoteDate,
	CryptoAssetQuoteReturn,
	CryptoAssetReturn,
	CryptoAssetReviewProposalReturn,
	CryptoAssetReviewResultReturn,
	CryptoNetworkAssetQuoteBody,
	CryptoNetworkAssetQuoteReturn,
	ReviewCryptoAssetProposalBody,
	UpdateCryptoAssetBody,
} from "../dto/crypto-asset";

const params = t.Object({ code: CryptoAssetCode });
const proposalParams = t.Object({ id: t.String({ maxLength: 36, minLength: 1 }) });
const quoteParams = t.Object({ code: CryptoAssetCode, date: CryptoAssetQuoteDate });
const networkQuoteParams = t.Object({
	code: CryptoAssetCode,
	networkId: t.String({ maxLength: 36, minLength: 1 }),
});
const quoteQuery = t.Object({
	networkId: t.Optional(t.String({ maxLength: 36, minLength: 1 })),
});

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
		async ({ request, params: { code }, query }) => {
			await requireAdmin(request);
			return listCryptoAssetQuotes(code, query.networkId);
		},
		{
			detail: { operationId: "getCryptoAssetsByCodeQuotes", tags: ["CryptoAssets"] },
			params,
			query: quoteQuery,
			response: t.Array(CryptoAssetQuoteReturn),
		},
	)
	.put(
		"/:code/quotes/:date",
		async ({ request, params: { code, date }, body, query }) => {
			await requireAdmin(request);
			return saveCryptoAssetQuote(code, date, body, query.networkId);
		},
		{
			body: CryptoAssetQuoteBody,
			detail: { operationId: "putCryptoAssetsByCodeQuotesByDate", tags: ["CryptoAssets"] },
			params: quoteParams,
			query: quoteQuery,
			response: CryptoAssetQuoteReturn,
		},
	)
	.delete(
		"/:code/quotes/:date",
		async ({ request, params: { code, date }, query }) => {
			await requireAdmin(request);
			return deleteCryptoAssetQuote(code, date, query.networkId);
		},
		{
			detail: { operationId: "deleteCryptoAssetsByCodeQuotesByDate", tags: ["CryptoAssets"] },
			params: quoteParams,
			query: quoteQuery,
			response: t.Object({ date: t.String() }),
		},
	)
	.get(
		"/:code/network-quotes",
		async ({ request, params: { code } }) => {
			await requireAdmin(request);
			return listCryptoNetworkAssetQuotes(code);
		},
		{
			detail: { operationId: "getCryptoAssetsByCodeNetworkQuotes", tags: ["CryptoAssets"] },
			params,
			response: t.Array(CryptoNetworkAssetQuoteReturn),
		},
	)
	.put(
		"/:code/network-quotes/:networkId",
		async ({ request, params: { code, networkId }, body }) => {
			await requireAdmin(request);
			return saveCryptoNetworkAssetQuote(code, networkId, body);
		},
		{
			body: CryptoNetworkAssetQuoteBody,
			detail: {
				operationId: "putCryptoAssetsByCodeNetworkQuotesByNetworkId",
				tags: ["CryptoAssets"],
			},
			params: networkQuoteParams,
			response: CryptoNetworkAssetQuoteReturn,
		},
	)
	.delete(
		"/:code/network-quotes/:networkId",
		async ({ request, params: { code, networkId } }) => {
			await requireAdmin(request);
			return deleteCryptoNetworkAssetQuote(code, networkId);
		},
		{
			detail: {
				operationId: "deleteCryptoAssetsByCodeNetworkQuotesByNetworkId",
				tags: ["CryptoAssets"],
			},
			params: networkQuoteParams,
			response: t.Object({ assetCode: t.String(), networkId: t.String() }),
		},
	);
