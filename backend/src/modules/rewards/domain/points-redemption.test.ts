import { describe, expect, test } from "bun:test";
import { assertPointsRedemption, type PointsRedemptionContext } from "./points-redemption";

const base: PointsRedemptionContext = {
	destinationAccountType: null,
	destinationIsPoints: false,
	hasPaymentCard: false,
	hasRecurrence: false,
	sourceIsPoints: true,
	type: "EXPENSE",
};

describe("assertPointsRedemption", () => {
	test("bill payment redeems points against a card and nothing else", () => {
		expect(assertPointsRedemption({ kind: "BILL_PAYMENT" }, { ...base, hasPaymentCard: true })).toEqual({
			kind: "BILL_PAYMENT",
			programId: null,
			receivedUnits: null,
			referenceAmount: null,
			referenceCurrency: null,
		});
		expect(() => assertPointsRedemption({ kind: "BILL_PAYMENT" }, base)).toThrow("cartão");
		expect(() =>
			assertPointsRedemption(
				{ kind: "BILL_PAYMENT" },
				{ ...base, destinationAccountType: "CHECKING", hasPaymentCard: true },
			),
		).toThrow("nenhuma conta de destino");
	});

	test("cash redemption requires a money destination account", () => {
		const cash = { ...base, destinationAccountType: "CHECKING", type: "TRANSFER" };
		expect(assertPointsRedemption({ kind: "CASH" }, cash)).toMatchObject({ kind: "CASH" });
		expect(() => assertPointsRedemption({ kind: "CASH" }, base)).toThrow("conta monetária");
		expect(() =>
			assertPointsRedemption({ kind: "CASH" }, { ...cash, destinationAccountType: "CRYPTO" }),
		).toThrow("investimento");
		expect(() =>
			assertPointsRedemption({ kind: "CASH" }, { ...cash, destinationAccountType: "REWARDS" }),
		).toThrow();
	});

	test("external miles redemption records program, received units and optional reference", () => {
		expect(
			assertPointsRedemption(
				{
					kind: "MILES",
					programId: "latam",
					receivedUnits: "18000",
					referenceAmount: "400.50",
					referenceCurrency: "brl",
				},
				base,
			),
		).toEqual({
			kind: "MILES",
			programId: "latam",
			receivedUnits: "18000",
			referenceAmount: "400.50",
			referenceCurrency: "BRL",
		});
		expect(() => assertPointsRedemption({ kind: "MILES", programId: "latam" }, base)).toThrow(
			"unidades recebidas",
		);
		expect(() => assertPointsRedemption({ kind: "MILES", receivedUnits: "18000" }, base)).toThrow(
			"programa",
		);
		expect(() =>
			assertPointsRedemption(
				{ kind: "MILES", programId: "latam", receivedUnits: "18000", referenceAmount: "1" },
				base,
			),
		).toThrow("juntos");
		expect(() =>
			assertPointsRedemption(
				{
					kind: "MILES",
					programId: "latam",
					receivedUnits: "18000",
					referenceAmount: "1",
					referenceCurrency: "BTC",
				},
				base,
			),
		).toThrow("fiduciária");
	});

	test("miles to another points account is a transfer without program", () => {
		const transfer: PointsRedemptionContext = {
			...base,
			destinationAccountType: "REWARDS",
			destinationIsPoints: true,
			type: "TRANSFER",
		};
		expect(assertPointsRedemption({ kind: "MILES" }, transfer)).toMatchObject({ kind: "MILES" });
		expect(() => assertPointsRedemption({ kind: "MILES", programId: "latam" }, transfer)).toThrow(
			"não informa programa",
		);
		expect(() =>
			assertPointsRedemption({ kind: "MILES", programId: "latam", receivedUnits: "10" }, base),
		).not.toThrow();
	});

	test("product redemption has no counterpart and rejects received units", () => {
		expect(
			assertPointsRedemption(
				{ kind: "PRODUCT", referenceAmount: "120", referenceCurrency: "BRL" },
				base,
			),
		).toMatchObject({ kind: "PRODUCT", referenceCurrency: "BRL" });
		expect(() => assertPointsRedemption({ kind: "PRODUCT", receivedUnits: "1" }, base)).toThrow(
			"unidades recebidas",
		);
		expect(() =>
			assertPointsRedemption({ kind: "PRODUCT" }, { ...base, destinationAccountType: "CHECKING" }),
		).toThrow("sem conta de destino");
	});

	test("requires a points origin and rejects recurrence and cashback reference", () => {
		expect(() => assertPointsRedemption({ kind: "PRODUCT" }, { ...base, sourceIsPoints: false })).toThrow(
			"conta de pontos",
		);
		expect(() => assertPointsRedemption({ kind: "PRODUCT" }, { ...base, hasRecurrence: true })).toThrow(
			"recorrente",
		);
		expect(() =>
			assertPointsRedemption(
				{ kind: "BILL_PAYMENT", referenceAmount: "1", referenceCurrency: "BRL" },
				{ ...base, hasPaymentCard: true },
			),
		).toThrow("exclusivo");
	});
});
