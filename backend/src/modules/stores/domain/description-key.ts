import { compact, withoutAcquirer } from "../../../../../shared/store-description";

export {
	descriptionKey,
	isUsablePattern,
	patternKey,
	startsWithStoreName,
	withoutAcquirer,
} from "../../../../../shared/store-description";

/** Marketplaces are the store of what is bought through them; the seller, restaurant or app stays in the description. */
const marketplaces = [
	{ name: "iFood", pattern: "ifd ?\\*|ifood([^a-z]|$)" },
	{ name: "Mercado Livre", pattern: "mercado ?livre([^a-z]|$)" },
	{ name: "Shopee", pattern: "shopee([^a-z]|$)" },
	{ name: "99 Food", pattern: "99 ?food([^a-z]|$)" },
	{ name: "Google Play", pattern: "(dl ?\\* ?)?google([^a-z]|$)" },
	{ name: "Amazon", pattern: "amazon ?(mktplc|marketplace)([^a-z]|$)" },
] as const;
/** Matches a lower-cased description; valid both in JavaScript and in PostgreSQL. */
export const MARKETPLACE_PATTERN = `^(${marketplaces.map(({ pattern }) => pattern).join("|")})`;
const matchers = marketplaces.map(({ name, pattern }) => ({ name, regex: new RegExp(`^(${pattern})`) }));

export const marketplaceName = (key: string) => matchers.find(({ regex }) => regex.test(key))?.name ?? null;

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
