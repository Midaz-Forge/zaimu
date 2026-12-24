import { HttpException } from "~/shared/errors";

export const TAG_MAX_LENGTH = 50;
export const TAGS_PER_RECORD = 20;

/** Trims and collapses whitespace; an empty result means the text is not a tag. */
export const normalizeTagText = (value: string) => value.replace(/\s+/g, " ").trim();

/** `tags` plus the `extra` ones it lacks, ignoring case, while the record has room for them. */
export function mergeTags(tags: readonly string[], extra: readonly string[]): string[] {
	const seen = new Set(tags.map(tag => tag.toLocaleLowerCase("pt-BR")));
	const added = extra.filter(tag => !seen.has(tag.toLocaleLowerCase("pt-BR")));
	return [...tags, ...added].slice(0, TAGS_PER_RECORD);
}

/**
 * The tag list a record stores: normalised text, no blanks, no repeats (case-insensitive, first spelling
 * wins) and a bounded size. Matching everywhere else is exact on this text.
 */
export function normalizeTags(tags: readonly string[] | undefined): string[] {
	const seen = new Set<string>();
	const result: string[] = [];
	for (const raw of tags ?? []) {
		const tag = normalizeTagText(raw);
		if (!tag) continue;
		if (tag.length > TAG_MAX_LENGTH) throw new HttpException("Tag inválida", 400);
		const key = tag.toLocaleLowerCase("pt-BR");
		if (seen.has(key)) continue;
		seen.add(key);
		result.push(tag);
	}
	if (result.length > TAGS_PER_RECORD) throw new HttpException("Tags demais", 400);
	return result;
}
