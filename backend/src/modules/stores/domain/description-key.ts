import { DEFAULT_PATTERN_POSITION, type PatternPosition } from "../../../../../shared/pattern-position";
import { compact, matchesStorePattern, withoutAcquirer } from "../../../../../shared/store-description";

export {
	defaultStorePosition,
	descriptionKey,
	isUsablePattern,
	literalPatternPositions,
	literalStorePosition,
	matchesStorePattern,
	startsWithStoreName,
	withoutAcquirer,
} from "../../../../../shared/store-description";

export interface StorePattern extends Record<string, unknown> {
	pattern: string;
	position: PatternPosition;
	storeName: string;
}
/** Marketplaces are the store of what is bought through them; the seller, restaurant or app stays in the description. */
export const systemPatterns: readonly StorePattern[] = [
	{ pattern: "99 food", position: "STARTS", storeName: "99 Food" },
	{ pattern: "amazon marketplace", position: "STARTS", storeName: "Amazon" },
	{ pattern: "amazon mktplc", position: "STARTS", storeName: "Amazon" },
	{ pattern: "google", position: "STARTS", storeName: "Google Play" },
	{ pattern: "ifd*", position: "STARTS", storeName: "iFood" },
	{ pattern: "ifood", position: "STARTS", storeName: "iFood" },
	{ pattern: "mercado livre", position: "STARTS", storeName: "Mercado Livre" },
	{ pattern: "shopee", position: "STARTS", storeName: "Shopee" },
];

export const marketplaceName = (key: string) =>
	systemPatterns.find(({ pattern, position }) => matchesStorePattern(key, pattern, position))?.storeName ??
	null;

const MIN_CATALOG_NAME = 4;

/** Finds the longest catalog name that starts a description; short names would match by accident. */
export function catalogMatcher(names: readonly string[]) {
	const candidates = names
		.map(name => ({ compacted: compact(name), name }))
		.filter(({ compacted }) => compacted.length >= MIN_CATALOG_NAME)
		.sort((a, b) => b.compacted.length - a.compacted.length || a.name.localeCompare(b.name));
	return (key: string) => {
		const texts = [compact(key), compact(withoutAcquirer(key))];
		return (
			candidates.find(({ compacted }) => texts.some(text => text.startsWith(compacted)))?.name ?? null
		);
	};
}

/** A sole trader is registered as its CNPJ root followed by the owner's name: a person's data, kept from AI. */
export const mayNamePerson = (key: string) => /(?<!\d)\d{2}\.?\d{3}\.?\d{3}(?!\d)/.test(key);

export { DEFAULT_PATTERN_POSITION };
