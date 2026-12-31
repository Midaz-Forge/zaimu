/** Where a pattern matches a description: shared by store and card tax rules. */
export const PATTERN_POSITIONS = ["STARTS", "ENDS", "CONTAINS", "EXACT"] as const;
export type PatternPosition = (typeof PATTERN_POSITIONS)[number];

/** Pattern matching is the default: a whole-description match would miss what contains it. */
export const DEFAULT_PATTERN_POSITION: PatternPosition = "CONTAINS";

export const PATTERN_POSITION_LABELS: Record<PatternPosition, string> = {
	CONTAINS: "Em qualquer posição",
	ENDS: "No final",
	EXACT: "Exato",
	STARTS: "No começo",
};

export function isPatternPosition(value: unknown): value is PatternPosition {
	return typeof value === "string" && (PATTERN_POSITIONS as readonly string[]).includes(value);
}

/** How a description matches the pattern, as a clause ("começa com “X”"). */
export function patternPositionClause(position: PatternPosition, pattern: string) {
	switch (position) {
		case "ENDS":
			return `termina com “${pattern}”`;
		case "EXACT":
			return `é exatamente “${pattern}”`;
		case "STARTS":
			return `começa com “${pattern}”`;
		default:
			return `contém “${pattern}”`;
	}
}

/** The rule as a standalone phrase, for lists and cards. */
export function patternPositionPhrase(position: PatternPosition, pattern: string) {
	const clause = patternPositionClause(position, pattern);
	return `${clause[0]!.toUpperCase()}${clause.slice(1)}`;
}
