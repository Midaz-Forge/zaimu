import { t } from "elysia";
import { CardNetworkDTO } from "~/modules/creditCards/infra/elysia/CardIdentityDTO";
import { InstitutionRefundPoliciesBody } from "./institution-refund-policies";

const Positive = t.Number({ exclusiveMinimum: 0 });
const CardTiersDTO = t.Array(t.String({ maxLength: 40, minLength: 1 }), { maxItems: 20 });
export const CashbackRuleDTO = t.Object({
	assetCode: t.Optional(t.Nullable(t.String({ pattern: "^[A-Z0-9]{2,12}$" }))),
	/** Card tiers the purchase card must belong to; empty covers every tier. */
	cardTiers: t.Optional(CardTiersDTO),
	cumulative: t.Boolean(),
	destinationType: t.Union([
		t.Literal("CASH"),
		t.Literal("CHECKING"),
		t.Literal("CRYPTO"),
		t.Literal("REWARDS"),
		t.Literal("SAVINGS"),
	]),
	/** Days until the user or a deposit confirms it; null credits it with the purchase. */
	estimatedDays: t.Nullable(t.Integer({ maximum: 730, minimum: 1 })),
	id: t.String({ maxLength: 36, minLength: 1 }),
	name: t.String({ maxLength: 100, minLength: 1 }),
	networkId: t.Optional(t.Nullable(t.String({ maxLength: 36, minLength: 1 }))),
	paymentScope: t.Union([
		t.Literal("ANY"),
		t.Literal("INSTITUTION"),
		t.Literal("INSTITUTION_ACCOUNT"),
		t.Literal("INSTITUTION_CARD"),
	]),
	rate: t.Number({ exclusiveMinimum: 0, maximum: 100 }),
	/** Store the destination account is restricted to; absent keeps it unrestricted. */
	restrictedStore: t.Optional(t.Nullable(t.String({ maxLength: 200, minLength: 1 }))),
	stores: t.Array(t.String({ maxLength: 200, minLength: 1 }), { maxItems: 50 }),
	/** Tags the purchase must have; empty covers every tag. */
	tags: t.Optional(t.Array(t.String({ maxLength: 50, minLength: 1 }), { maxItems: 20 })),
});
export const InstitutionCardRulesDTO = t.Object({
	cardNetwork: t.Optional(CardNetworkDTO),
	/** Card tiers the institution offers; empty while none is organized. */
	cardTiers: t.Optional(CardTiersDTO),
	cashback: t.Nullable(
		t.Object({
			assetCode: t.Optional(t.String({ pattern: "^[A-Z0-9]{2,12}$" })),
			conversionAmount: t.Nullable(Positive),
			/** Points only: fiat currency of the display conversion. */
			conversionCurrency: t.Optional(t.String({ pattern: "^[A-Z]{3}$" })),
			conversionPoints: t.Nullable(Positive),
			/** Cashback: percentage of purchases in a currency other than the card's; absent uses `rate`. */
			internationalRate: t.Optional(Positive),
			kind: t.Union([t.Literal("CASHBACK"), t.Literal("POINTS")]),
			/** Cashback: percentage of national purchases (same currency as the card). Points: points earned at each spend unit. */
			rate: Positive,
			/** Points only: `rate` points are earned at each `spendAmount` of `spendCurrency`. */
			spendAmount: t.Optional(Positive),
			spendCurrency: t.Optional(t.String({ pattern: "^[A-Z]{3}$" })),
			/** Fixed yield percentage per period; replaces the legacy reference fields. */
			yieldFixedRate: t.Optional(t.Nullable(Positive)),
			yieldPeriod: t.Nullable(t.Union([t.Literal("MONTHLY"), t.Literal("YEARLY")])),
			/** Legacy reference-based yield, still read from older rules. */
			yieldReferencePercentage: t.Optional(t.Nullable(Positive)),
			yieldReferenceRate: t.Optional(t.Nullable(Positive)),
		}),
	),
	cashbackRules: t.Optional(t.Array(CashbackRuleDTO, { maxItems: 50 })),
	/** Rules known to be equal to the default, instead of merely not informed. */
	confirmed: t.Optional(
		t.Array(t.Union([t.Literal("cashback"), t.Literal("workingDueDate")]), { uniqueItems: true }),
	),
	installmentMode: t.Optional(t.Union([t.Literal("PER_CYCLE"), t.Literal("PER_MONTH")])),
	loan: t.Optional(
		t.Nullable(
			t.Object({
				dayCount: t.Union([t.Literal("MONTHLY"), t.Literal("ACTUAL_30")]),
				quoteRounding: t.Optional(t.Union([t.Literal("PER_INSTALLMENT"), t.Literal("TOTAL")])),
				workingDueDate: t.Boolean(),
			}),
		),
	),
	loanPaymentSameInstitution: t.Optional(t.Boolean()),
	transitionMode: t.Optional(t.Union([t.Literal("EXTRA_CYCLE"), t.Literal("NEXT_CYCLE")])),
	workingDueDate: t.Boolean(),
});
export type InstitutionCardRulesDTO = typeof InstitutionCardRulesDTO.static;

/** Fields a profile states differently from the card rules: `null` means the profile has none. */
export const ProfileOnlyRulesDTO = t.Object({
	...InstitutionRefundPoliciesBody.properties,
	cardNetwork: t.Optional(t.Nullable(CardNetworkDTO)),
	creditInstallmentRemainderOnFirst: t.Optional(t.Boolean()),
	creditStatementClosingInclusive: t.Optional(t.Boolean()),
	loan: t.Optional(
		t.Nullable(
			t.Object({
				dayCount: t.Optional(t.Union([t.Literal("MONTHLY"), t.Literal("ACTUAL_30")])),
				quoteRounding: t.Optional(t.Union([t.Literal("PER_INSTALLMENT"), t.Literal("TOTAL")])),
				workingDueDate: t.Optional(t.Boolean()),
			}),
		),
	),
});
/** Only what the profile changes; an absent field follows the institution. */
export const InstitutionProfileRulesDTO = t.Object({
	...t.Partial(InstitutionCardRulesDTO).properties,
	...ProfileOnlyRulesDTO.properties,
});
export type InstitutionProfileRulesDTO = typeof InstitutionProfileRulesDTO.static;
