import {
	type CardTaxRuleConfig,
	IOF_INTERNATIONAL_CODE,
	isRecognizedCardTaxFeeName,
	matchesCardTaxDescription,
} from "~/modules/bank-sync/domain/card-tax-match";
import { HttpException } from "~/shared/errors";
import { queryRaw, withRawTransaction } from "~/shared/infra/sql";
import {
	DEFAULT_PATTERN_POSITION,
	isPatternPosition,
	type PatternPosition,
} from "../../../../shared/pattern-position";

export interface CardTaxRule extends Omit<CardTaxRuleConfig, "exclusionPattern" | "feeName"> {
	createdAt: string;
	exclusionPattern: string | null;
	feeName: string | null;
	id: string;
	name: string;
	updatedAt: string;
}
interface CardTaxRuleRow extends Record<string, unknown> {
	code: string;
	countryCode: string;
	createdAt: Date;
	currency: string;
	descriptionPattern: string;
	descriptionPosition: PatternPosition;
	exclusionPattern: string | null;
	exclusionPosition: PatternPosition;
	feeName: string | null;
	id: string;
	isActive: boolean;
	name: string;
	ratePercent: string | number;
	updatedAt: Date;
}
const toRule = (row: CardTaxRuleRow): CardTaxRule => ({
	code: row.code,
	countryCode: row.countryCode,
	createdAt: row.createdAt.toISOString(),
	currency: row.currency,
	descriptionPattern: row.descriptionPattern,
	descriptionPosition: row.descriptionPosition,
	exclusionPattern: row.exclusionPattern,
	exclusionPosition: row.exclusionPosition,
	feeName: row.feeName,
	id: row.id,
	isActive: row.isActive,
	name: row.name,
	ratePercent: Number(row.ratePercent),
	updatedAt: row.updatedAt.toISOString(),
});
const ruleColumns = `"id","countryCode","currency","code","name","ratePercent"::text AS "ratePercent","descriptionPattern","descriptionPosition","exclusionPattern","exclusionPosition","feeName","isActive","createdAt","updatedAt"`;

export async function getActiveCardTaxRule(input: {
	code?: string;
	countryCode: string | null | undefined;
	currency: string | null | undefined;
}) {
	if (!input.countryCode || !input.currency) return null;
	const [row] = await queryRaw<CardTaxRuleRow>(
		`SELECT ${ruleColumns} FROM "CardTaxRule" WHERE "countryCode"=$1 AND "currency"=$2 AND "code"=$3 AND "isActive"=true LIMIT 1`,
		[input.countryCode.toUpperCase(), input.currency.toUpperCase(), input.code ?? IOF_INTERNATIONAL_CODE],
	);
	return row ? toRule(row) : null;
}

/** The rule of the card's issuer country and billing currency; no rule means no automatic tax matching. */
export async function getCardTaxRuleForCard(creditCardId: string, code = IOF_INTERNATIONAL_CODE) {
	const [card] = await queryRaw<{ countryCode: string | null; currency: string }>(
		`SELECT c."currency", a."countryCode" FROM "CreditCard" c JOIN "FinancialAccount" a ON a."id"=c."financialAccountId" WHERE c."id"=$1`,
		[creditCardId],
	);
	return card
		? getActiveCardTaxRule({ code, countryCode: card.countryCode, currency: card.currency })
		: null;
}

/** A rule that can name a fee, without needing the matching rate. */
type CardTaxNameRule = Pick<
	CardTaxRuleConfig,
	| "descriptionPattern"
	| "descriptionPosition"
	| "exclusionPattern"
	| "exclusionPosition"
	| "feeName"
	| "isActive"
>;

/**
 * The name a fee receives when associated by hand: an explicit title chosen by the user stays; an untouched title
 * (or none) follows the active card tax rule when the source line matches it, as automatic association does.
 */
export function cardTaxFeeName(
	description: string,
	requestedName: string | undefined,
	rule: CardTaxNameRule | null,
) {
	const descriptionName = description.trim();
	const requested = requestedName?.trim();
	const fallback = (requestedName ?? description).trim().slice(0, 100);
	if (!fallback) return fallback;
	if (requestedName !== undefined && requested !== descriptionName) return fallback;
	return rule?.feeName && matchesCardTaxDescription(description, rule)
		? rule.feeName.slice(0, 100)
		: fallback;
}

export async function resolveCardTaxFeeName(
	creditCardId: string,
	description: string,
	requestedName?: string,
) {
	const untouched = requestedName === undefined || requestedName.trim() === description.trim();
	const rule = untouched ? await getCardTaxRuleForCard(creditCardId) : null;
	return cardTaxFeeName(description, requestedName, rule);
}

export async function listCardTaxRules() {
	const rows = await queryRaw<CardTaxRuleRow>(
		`SELECT ${ruleColumns} FROM "CardTaxRule" ORDER BY "countryCode","currency","code"`,
	);
	return rows.map(toRule);
}

interface CardTaxRuleInput {
	code: string;
	countryCode: string;
	currency: string;
	descriptionPattern: string;
	descriptionPosition?: PatternPosition;
	exclusionPattern?: string | null;
	exclusionPosition?: PatternPosition;
	feeName?: string | null;
	isActive?: boolean;
	name: string;
	ratePercent: number;
}

function validateRule(input: CardTaxRuleInput) {
	const countryCode = input.countryCode.trim().toUpperCase();
	const currency = input.currency.trim().toUpperCase();
	const code = input.code.trim().toUpperCase();
	const name = input.name.trim();
	const descriptionPattern = input.descriptionPattern.trim();
	const descriptionPosition = input.descriptionPosition ?? DEFAULT_PATTERN_POSITION;
	const exclusionPattern = input.exclusionPattern?.trim() || null;
	const exclusionPosition = input.exclusionPosition ?? DEFAULT_PATTERN_POSITION;
	const feeName = input.feeName?.trim() || null;
	if (!/^[A-Z]{2}$/.test(countryCode)) throw new HttpException("Informe o país com duas letras", 400);
	if (!/^[A-Z]{3}$/.test(currency)) throw new HttpException("Informe a moeda com três letras", 400);
	if (!/^[A-Z][A-Z0-9_]{1,39}$/.test(code)) throw new HttpException("Informe o código da regra", 400);
	if (!name || name.length > 100) throw new HttpException("Informe o nome da regra", 400);
	if (!Number.isFinite(input.ratePercent) || input.ratePercent <= 0 || input.ratePercent > 100)
		throw new HttpException("Informe uma alíquota entre 0 e 100", 400);
	if (!isPatternPosition(descriptionPosition)) throw new HttpException("Posição do padrão inválida", 400);
	if (!isPatternPosition(exclusionPosition)) throw new HttpException("Posição do padrão inválida", 400);
	if (!descriptionPattern) throw new HttpException("Informe o padrão da descrição", 400);
	try {
		new RegExp(descriptionPattern, "iu");
		if (exclusionPattern) new RegExp(exclusionPattern, "iu");
	} catch {
		throw new HttpException("Padrão de descrição inválido", 400);
	}
	if (feeName && feeName.length > 100)
		throw new HttpException("O nome da taxa deve ter até 100 caracteres", 400);
	if (
		feeName &&
		!isRecognizedCardTaxFeeName(feeName, {
			descriptionPattern,
			descriptionPosition,
			exclusionPattern,
			exclusionPosition,
		})
	)
		throw new HttpException(
			"O nome da taxa deve casar com o padrão da descrição e não com o de exclusão",
			400,
		);
	return {
		code,
		countryCode,
		currency,
		descriptionPattern,
		descriptionPosition,
		exclusionPattern,
		exclusionPosition,
		feeName,
		name,
	};
}

export async function saveCardTaxRule(input: CardTaxRuleInput, id?: string) {
	const values = validateRule(input);
	return withRawTransaction(async query => {
		if (id && !(await query<{ id: string }>(`SELECT "id" FROM "CardTaxRule" WHERE "id"=$1`, [id])).length)
			throw new HttpException("Regra não encontrada", 404);
		const [duplicate] = await query<{ id: string }>(
			`SELECT "id" FROM "CardTaxRule" WHERE "countryCode"=$1 AND "currency"=$2 AND "code"=$3 AND ($4::text IS NULL OR "id"<>$4)`,
			[values.countryCode, values.currency, values.code, id ?? null],
		);
		if (duplicate) throw new HttpException("Já existe uma regra para este país, moeda e código", 409);
		const ruleId = id ?? crypto.randomUUID();
		if (id) {
			const [updated] = await query<{ id: string }>(
				`UPDATE "CardTaxRule" SET "countryCode"=$2,"currency"=$3,"code"=$4,"name"=$5,"ratePercent"=$6,"descriptionPattern"=$7,"exclusionPattern"=$8,"isActive"=$9,"feeName"=$10,"descriptionPosition"=$11,"exclusionPosition"=$12,"updatedAt"=now() WHERE "id"=$1 RETURNING "id"`,
				[
					id,
					values.countryCode,
					values.currency,
					values.code,
					values.name,
					input.ratePercent,
					values.descriptionPattern,
					values.exclusionPattern,
					input.isActive ?? true,
					values.feeName,
					values.descriptionPosition,
					values.exclusionPosition,
				],
			);
			if (!updated) throw new HttpException("Regra não encontrada", 404);
		} else
			await query(
				`INSERT INTO "CardTaxRule" ("id","countryCode","currency","code","name","ratePercent","descriptionPattern","exclusionPattern","isActive","feeName","descriptionPosition","exclusionPosition") VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
				[
					ruleId,
					values.countryCode,
					values.currency,
					values.code,
					values.name,
					input.ratePercent,
					values.descriptionPattern,
					values.exclusionPattern,
					input.isActive ?? true,
					values.feeName,
					values.descriptionPosition,
					values.exclusionPosition,
				],
			);
		return { id: ruleId };
	});
}

export async function setCardTaxRuleActive(id: string, isActive: boolean) {
	const rows = await queryRaw<{ id: string }>(
		`UPDATE "CardTaxRule" SET "isActive"=$2,"updatedAt"=now() WHERE "id"=$1 RETURNING "id"`,
		[id, isActive],
	);
	if (!rows.length) throw new HttpException("Regra não encontrada", 404);
	return { success: true };
}

export { IOF_INTERNATIONAL_CODE, matchesCardTaxDescription };
