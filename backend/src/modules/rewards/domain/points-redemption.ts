import { isCryptoAsset, toMinorUnits } from "@zaimu/finance/money";
import { HttpException } from "~/shared/errors";

export type PointsRedemptionKind = "BILL_PAYMENT" | "CASH" | "MILES" | "PRODUCT";

export const POINTS_REDEMPTION_KINDS: PointsRedemptionKind[] = ["BILL_PAYMENT", "CASH", "MILES", "PRODUCT"];

export interface PointsRedemptionInput {
	kind: PointsRedemptionKind;
	programId?: null | string;
	receivedUnits?: null | string;
	referenceAmount?: null | string;
	referenceCurrency?: null | string;
}

/** What the underlying transaction looks like once the redemption is applied. */
export interface PointsRedemptionContext {
	/** Transaction type the redemption resolves to. */
	type: string;
	sourceIsPoints: boolean;
	destinationIsPoints: boolean;
	/** FinancialAccount type of the destination account, when there is one. */
	destinationAccountType?: null | string;
	hasPaymentCard: boolean;
	hasRecurrence: boolean;
}

export interface NormalizedPointsRedemption {
	kind: PointsRedemptionKind;
	programId: string | null;
	receivedUnits: string | null;
	referenceAmount: string | null;
	referenceCurrency: string | null;
}

const decimalPattern = /^\d{1,20}(?:\.\d{1,18})?$/;
const moneyAccountTypes = new Set(["CHECKING", "SAVINGS", "CASH", "INVESTMENT"]);

/** Validates a redemption against the transaction it will back; points are always the origin side. */
export function assertPointsRedemption(
	input: PointsRedemptionInput,
	context: PointsRedemptionContext,
): NormalizedPointsRedemption {
	if (!POINTS_REDEMPTION_KINDS.includes(input.kind))
		throw new HttpException("Tipo de resgate inválido", 400);
	if (!context.sourceIsPoints)
		throw new HttpException("Resgate exige uma conta de pontos como origem", 400);
	if (context.hasRecurrence) throw new HttpException("Resgate não pode ser recorrente", 400);

	const programId = input.programId ?? null;
	const receivedUnits = input.receivedUnits == null ? null : String(input.receivedUnits).trim() || null;
	const referenceAmount =
		input.referenceAmount == null ? null : String(input.referenceAmount).trim() || null;
	const referenceCurrency =
		input.referenceCurrency == null ? null : String(input.referenceCurrency).trim().toUpperCase() || null;

	const hasDestination = context.destinationAccountType != null;
	const allowsReference = input.kind === "MILES" || input.kind === "PRODUCT";
	if ((referenceAmount === null) !== (referenceCurrency === null))
		throw new HttpException("Informe valor e moeda de referência juntos", 400);
	if (referenceCurrency !== null && !allowsReference)
		throw new HttpException("Valor de referência é exclusivo de milhas e produtos", 400);
	if (referenceAmount !== null) {
		if (!decimalPattern.test(referenceAmount) || Number(referenceAmount) <= 0)
			throw new HttpException("Informe um valor de referência maior que zero", 400);
		if (!/^[A-Z]{3}$/.test(referenceCurrency!) || isCryptoAsset(referenceCurrency!))
			throw new HttpException("O valor de referência deve usar moeda fiduciária", 400);
		toMinorUnits(Number(referenceAmount), referenceCurrency!, 1);
	}

	switch (input.kind) {
		case "BILL_PAYMENT": {
			if (context.type !== "EXPENSE" || hasDestination || !context.hasPaymentCard)
				throw new HttpException("Resgate de fatura exige um cartão e nenhuma conta de destino", 400);
			if (programId !== null || receivedUnits !== null)
				throw new HttpException("Resgate de fatura não informa programa nem unidades recebidas", 400);
			return {
				kind: input.kind,
				programId: null,
				receivedUnits: null,
				referenceAmount,
				referenceCurrency,
			};
		}
		case "CASH": {
			if (context.type !== "TRANSFER" || !hasDestination || context.destinationIsPoints)
				throw new HttpException("Resgate em dinheiro exige uma conta monetária de destino", 400);
			if (!moneyAccountTypes.has(context.destinationAccountType ?? ""))
				throw new HttpException(
					"Resgate em dinheiro exige uma conta corrente, poupança, dinheiro ou investimento",
					400,
				);
			if (context.hasPaymentCard)
				throw new HttpException("Resgate em dinheiro não aceita cartão de crédito", 400);
			if (programId !== null || receivedUnits !== null)
				throw new HttpException(
					"Resgate em dinheiro não informa programa nem unidades recebidas",
					400,
				);
			return {
				kind: input.kind,
				programId: null,
				receivedUnits: null,
				referenceAmount,
				referenceCurrency,
			};
		}
		case "MILES": {
			if (context.hasPaymentCard)
				throw new HttpException("Resgate de milhas não aceita cartão de crédito", 400);
			if (context.destinationIsPoints) {
				if (context.type !== "TRANSFER")
					throw new HttpException(
						"Transferência para conta de pontos deve ser uma transferência",
						400,
					);
				if (programId !== null || receivedUnits !== null)
					throw new HttpException(
						"Transferência para conta de pontos não informa programa nem unidades recebidas",
						400,
					);
				return {
					kind: input.kind,
					programId: null,
					receivedUnits: null,
					referenceAmount,
					referenceCurrency,
				};
			}
			if (context.type !== "EXPENSE" || hasDestination)
				throw new HttpException(
					"Resgate para programa externo exige uma saída sem conta de destino",
					400,
				);
			if (programId === null)
				throw new HttpException("Selecione o programa de destino do resgate", 400);
			if (receivedUnits === null || !decimalPattern.test(receivedUnits) || Number(receivedUnits) <= 0)
				throw new HttpException("Informe as unidades recebidas no programa", 400);
			return { kind: input.kind, programId, receivedUnits, referenceAmount, referenceCurrency };
		}
		case "PRODUCT": {
			if (context.type !== "EXPENSE" || hasDestination || context.hasPaymentCard)
				throw new HttpException(
					"Resgate de produto exige uma saída sem conta de destino nem cartão",
					400,
				);
			if (receivedUnits !== null)
				throw new HttpException("Resgate de produto não informa unidades recebidas", 400);
			return { kind: input.kind, programId, receivedUnits: null, referenceAmount, referenceCurrency };
		}
	}
}
