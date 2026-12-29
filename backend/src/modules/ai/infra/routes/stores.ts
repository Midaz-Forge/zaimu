import Elysia, { t } from "elysia";
import { requireUserId } from "~/modules/auth";
import { MAX_MERCHANT_NAMES } from "../../application/merchant-normalization";
import { suggestStores } from "../../application/store-suggestions";

export const SuggestAiStoresDTO = t.Object({
	/** Keys of `GET /bank-sync/stores` groups. */
	keys: t.Array(t.String({ maxLength: 500 }), { maxItems: MAX_MERCHANT_NAMES, minItems: 1 }),
});
export type SuggestAiStoresDTO = typeof SuggestAiStoresDTO.static;

export const SuggestAiStoresReturn = t.Object({
	suggestions: t.Array(
		t.Object({
			/** The store does not exist in the catalog yet. */
			isNew: t.Boolean(),
			key: t.String(),
			storeName: t.String(),
		}),
	),
});
export type SuggestAiStoresReturn = typeof SuggestAiStoresReturn.static;

export const storesRoutes = new Elysia().post(
	"/suggest-stores",
	async ({ body, request }) => ({
		suggestions: await suggestStores(await requireUserId(request), body.keys),
	}),
	{
		body: SuggestAiStoresDTO,
		detail: { operationId: "suggestAiStores" },
		response: SuggestAiStoresReturn,
	},
);
