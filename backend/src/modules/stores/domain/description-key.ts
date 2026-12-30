import { compact, startsWithStoreName, withoutAcquirer } from "../../../../../shared/store-description";

export {
	descriptionKey,
	isUsablePattern,
	startsWithStoreName,
	withoutAcquirer,
} from "../../../../../shared/store-description";

export interface StorePattern extends Record<string, unknown> {
	pattern: string;
	storeName: string;
}
/** Marketplaces are the store of what is bought through them; the seller, restaurant or app stays in the description. */
export const systemPatterns: readonly StorePattern[] = [
	{ pattern: "99 food", storeName: "99 Food" },
	{ pattern: "amazon marketplace", storeName: "Amazon" },
	{ pattern: "amazon mktplc", storeName: "Amazon" },
	{ pattern: "google", storeName: "Google Play" },
	{ pattern: "ifd*", storeName: "iFood" },
	{ pattern: "ifood", storeName: "iFood" },
	{ pattern: "mercado livre", storeName: "Mercado Livre" },
	{ pattern: "shopee", storeName: "Shopee" },
];

export const marketplaceName = (key: string) =>
	systemPatterns.find(({ pattern }) => startsWithStoreName(key, pattern))?.storeName ?? null;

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
