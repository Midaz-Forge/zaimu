import type { TLiteral } from "@sinclair/typebox";
import { CARD_NETWORKS, type CardNetwork } from "@zaimu/finance/card-identity";
import { t } from "elysia";

// The cast keeps the static type: a mapped array of literals would infer as `never`.
export const CardNetworkDTO = t.Union(
	CARD_NETWORKS.map(network => t.Literal(network)) as [TLiteral<CardNetwork>],
);
export const LastFourDigitsDTO = t.String({ pattern: "^[0-9]{4}$" });
export const CardTierDTO = t.String({ maxLength: 50, minLength: 1 });

/** Identity printed on the card face: its network, tier and the last four digits of its number. */
export const cardIdentityInput = {
	cardNetwork: t.Optional(t.Nullable(CardNetworkDTO)),
	cardTier: t.Optional(t.Nullable(CardTierDTO)),
	lastFourDigits: t.Optional(t.Nullable(LastFourDigitsDTO)),
};
// Stored as text: readers check it against CARD_NETWORKS before drawing a mark.
export const cardIdentityReturn = {
	cardNetwork: t.Optional(t.Union([t.Null(), t.String()])),
	cardTier: t.Optional(t.Union([t.Null(), t.String()])),
	lastFourDigits: t.Optional(t.Union([t.Null(), t.String()])),
};
