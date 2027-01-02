import {
	defaultCardRules,
	type InstitutionCardRules,
	type InstitutionProfileRules,
	isRuleDefined,
} from "@zaimu/finance/institution-card-rules";

export type MergeResolution = "SOURCE" | "TARGET";
export type MergeResolutions = Record<string, MergeResolution>;

export interface InstitutionRuleFields {
	accountTypes: string[] | null;
	creditCardRules: InstitutionCardRules | null;
	creditInstallmentRemainderOnFirst: boolean | null;
	creditRefundLaterStatementPolicy: string | null;
	creditRefundSameStatementPolicy: string | null;
	creditStatementClosingInclusive: boolean | null;
	currency: string | null;
}

export interface MergeConflict {
	kind: "POLICY" | "RULE";
	key: string;
	source: unknown;
	target: unknown;
}

interface RuleContext {
	conflicts: MergeConflict[];
	resolutions: MergeResolutions;
	unresolved: string[];
}

function normalized(value: unknown): unknown {
	if (value === null || typeof value !== "object") return value;
	if (Array.isArray(value)) return value.map(normalized);
	return Object.fromEntries(
		Object.entries(value as Record<string, unknown>)
			.filter(([, item]) => item !== undefined)
			.toSorted(([left], [right]) => left.localeCompare(right))
			.map(([key, item]) => [key, normalized(item)]),
	);
}

export function sameRuleValue(left: unknown, right: unknown) {
	return JSON.stringify(normalized(left)) === JSON.stringify(normalized(right));
}

const sameSet = (left: string[], right: string[]) =>
	left.length === right.length && left.every(item => right.includes(item));

/** Chooses between two known values, recording a conflict only when both are known and differ. */
function decide<T>(
	ctx: RuleContext,
	key: string,
	source: T,
	target: T,
	sourceKnown: boolean,
	targetKnown: boolean,
	same?: (left: T, right: T) => boolean,
): T | undefined {
	if (sourceKnown && targetKnown && !(same ? same(source, target) : sameRuleValue(source, target))) {
		ctx.conflicts.push({ key, kind: "RULE", source, target });
		const resolution = ctx.resolutions[key];
		if (resolution === "SOURCE") return source;
		if (resolution === "TARGET") return target;
		ctx.unresolved.push(key);
		return target;
	}
	if (sourceKnown) return source;
	if (targetKnown) return target;
	return undefined;
}

const optional = (value: unknown) => value !== null && value !== undefined;

function mergeScalar<T>(
	ctx: RuleContext,
	key: string,
	source: T | null | undefined,
	target: T | null | undefined,
	same?: (left: NonNullable<T>, right: NonNullable<T>) => boolean,
): T | null {
	const result = decide(
		ctx,
		key,
		source,
		target,
		optional(source),
		optional(target),
		same ? (left, right) => same(left as NonNullable<T>, right as NonNullable<T>) : undefined,
	);
	return result === undefined || result === null ? null : result;
}

/**
 * Merges the institution-level known rules. A rule only one side sets is carried over; when both set
 * different values, the admin resolves it explicitly. Unknown (`null`) rules stay unknown.
 */
export function mergeInstitutionRules(
	source: InstitutionRuleFields,
	target: InstitutionRuleFields,
	resolutions: MergeResolutions = {},
): { conflicts: MergeConflict[]; fields: InstitutionRuleFields; unresolved: string[] } {
	const ctx: RuleContext = { conflicts: [], resolutions, unresolved: [] };
	const fields: InstitutionRuleFields = {
		accountTypes: mergeScalar<string[]>(
			ctx,
			"accountTypes",
			source.accountTypes,
			target.accountTypes,
			sameSet,
		),
		creditCardRules: mergeCardRules(
			source.creditCardRules,
			target.creditCardRules,
			ctx,
			"creditCardRules.",
		),
		creditInstallmentRemainderOnFirst: mergeScalar<boolean>(
			ctx,
			"creditInstallmentRemainderOnFirst",
			source.creditInstallmentRemainderOnFirst,
			target.creditInstallmentRemainderOnFirst,
		),
		creditRefundLaterStatementPolicy: mergeScalar<string>(
			ctx,
			"creditRefundLaterStatementPolicy",
			source.creditRefundLaterStatementPolicy,
			target.creditRefundLaterStatementPolicy,
		),
		creditRefundSameStatementPolicy: mergeScalar<string>(
			ctx,
			"creditRefundSameStatementPolicy",
			source.creditRefundSameStatementPolicy,
			target.creditRefundSameStatementPolicy,
		),
		creditStatementClosingInclusive: mergeScalar<boolean>(
			ctx,
			"creditStatementClosingInclusive",
			source.creditStatementClosingInclusive,
			target.creditStatementClosingInclusive,
		),
		currency: mergeScalar<string>(ctx, "currency", source.currency, target.currency),
	};
	return { conflicts: ctx.conflicts, fields, unresolved: ctx.unresolved };
}

const CARD_RULE_KEYS = [
	"workingDueDate",
	"cashback",
	"cashbackYield",
	"loan",
	"loanPaymentSameInstitution",
	"cardNetwork",
	"cardTiers",
	"transitionMode",
	"installmentMode",
	"cashbackRules",
] as const;

type CardRuleKey = (typeof CARD_RULE_KEYS)[number];

function mergeCardRules(
	source: InstitutionCardRules | null,
	target: InstitutionCardRules | null,
	ctx: RuleContext,
	keyPrefix: string,
): InstitutionCardRules {
	const result = { ...(target ?? defaultCardRules) } as unknown as Record<string, unknown>;
	const confirmed = new Set<"cashback" | "workingDueDate">();
	for (const key of CARD_RULE_KEYS) {
		const sourceKnown = isRuleDefined(source, key);
		const targetKnown = isRuleDefined(target, key);
		const sourceValue = source?.[key];
		const targetValue = target?.[key];
		if (!sourceKnown && !targetKnown) {
			if (key === "workingDueDate" || key === "cashback" || key === "cashbackYield")
				result[key] = defaultCardRules[key];
			else delete result[key];
			continue;
		}
		let value: unknown;
		if (sourceKnown && targetKnown && !sameRuleValue(sourceValue, targetValue)) {
			ctx.conflicts.push({
				key: `${keyPrefix}${key}`,
				kind: "RULE",
				source: sourceValue,
				target: targetValue,
			});
			const resolution = ctx.resolutions[`${keyPrefix}${key}`];
			if (resolution === "SOURCE") value = sourceValue;
			else if (resolution === "TARGET") value = targetValue;
			else {
				ctx.unresolved.push(`${keyPrefix}${key}`);
				value = targetValue;
			}
		} else if (sourceKnown && !targetKnown) value = sourceValue;
		else value = targetValue;
		if (key === "workingDueDate" || key === "cashback" || key === "cashbackYield") {
			result[key] = value;
			if (
				(key === "workingDueDate" || key === "cashback") &&
				sameRuleValue(value, defaultCardRules[key])
			)
				confirmed.add(key);
		} else if (value === null || value === undefined) delete result[key];
		else result[key] = value;
	}
	const ordered = [...confirmed].toSorted();
	if (ordered.length) result.confirmed = ordered;
	else delete result.confirmed;
	return result as unknown as InstitutionCardRules;
}

const PROFILE_RULE_KEYS = [
	"cardNetwork",
	"cardTiers",
	"cashback",
	"cashbackRules",
	"cashbackYield",
	"creditInstallmentRemainderOnFirst",
	"creditRefundLaterStatementPolicy",
	"creditRefundSameStatementPolicy",
	"creditStatementClosingInclusive",
	"installmentMode",
	"loan",
	"loanPaymentSameInstitution",
	"transitionMode",
	"workingDueDate",
] as const;

const profileRuleKnown = (rules: InstitutionProfileRules | null, key: string) =>
	!!rules && Object.hasOwn(rules, key) && (rules as Record<string, unknown>)[key] !== undefined;

/**
 * Merges the default profile overrides. An absent key follows the institution; a present one states
 * the profile's own value, so a conflict is two present, different values.
 */
export function mergeDefaultProfileRules(
	source: InstitutionProfileRules | null,
	target: InstitutionProfileRules | null,
	resolutions: MergeResolutions = {},
	keyPrefix = "profile.default.",
): { conflicts: MergeConflict[]; rules: InstitutionProfileRules | null; unresolved: string[] } {
	const ctx: RuleContext = { conflicts: [], resolutions, unresolved: [] };
	const result: Record<string, unknown> = { ...(target ?? {}) };
	for (const key of PROFILE_RULE_KEYS) {
		const sourceKnown = profileRuleKnown(source, key);
		const targetKnown = profileRuleKnown(target, key);
		const sourceValue = (source as Record<string, unknown> | null)?.[key];
		const targetValue = (target as Record<string, unknown> | null)?.[key];
		if (!sourceKnown && !targetKnown) {
			delete result[key];
			continue;
		}
		let value: unknown;
		if (sourceKnown && targetKnown && !sameRuleValue(sourceValue, targetValue)) {
			ctx.conflicts.push({
				key: `${keyPrefix}${key}`,
				kind: "RULE",
				source: sourceValue,
				target: targetValue,
			});
			const resolution = ctx.resolutions[`${keyPrefix}${key}`];
			if (resolution === "SOURCE") value = sourceValue;
			else if (resolution === "TARGET") value = targetValue;
			else {
				ctx.unresolved.push(`${keyPrefix}${key}`);
				value = targetValue;
			}
		} else if (sourceKnown && !targetKnown) value = sourceValue;
		else value = targetValue;
		if (value === undefined) delete result[key];
		else result[key] = value;
	}
	return {
		conflicts: ctx.conflicts,
		rules: Object.keys(result).length ? (result as InstitutionProfileRules) : null,
		unresolved: ctx.unresolved,
	};
}
