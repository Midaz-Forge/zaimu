import { DEFAULT_PATTERN_POSITION, type PatternPosition } from "./pattern-position";
/**
 * What identifies an establishment in a bank description: case, accents, spacing and the installment suffix
 * ("Mercadolivre*Mercadol 1/4") vary between lines of the same one.
 */
export const descriptionKey = (description: string) =>
	description
		.normalize("NFKD")
		.replace(/\p{Diacritic}/gu, "")
		.toLowerCase()
		.replace(/\s+/g, " ")
		.replace(/ ?\* ?/g, "*")
		.trim()
		.replace(/ \d{1,2}\/\d{1,2}$/, "")
		.slice(0, 500);

/** Payment processors that prefix the establishment's name. */
const acquirer = /^(pag|mp|ec|pg|pp|paypal|ebn|sumup|ton|picpay|dl)\*/;
export const withoutAcquirer = (key: string) => key.replace(acquirer, "");

export const compact = (text: string) => descriptionKey(text).replace(/[^a-z0-9]/g, "");

/** A pattern has to point to a store: too short, or a payment processor alone ("Pag*"), would cover many. */
export function isUsablePattern(pattern: string) {
	const key = descriptionKey(pattern);
	return compact(key).length >= 3 && withoutAcquirer(key.endsWith("*") ? key : `${key}*`) !== "";
}

const isWordCharacter = (character: string | undefined) => /[a-z0-9]/.test(character ?? "");

/** Whole-word boundaries around the substring starting at `start` with `length`. */
function hasWordBoundaries(text: string, start: number, length: number) {
	return (
		!(isWordCharacter(text[start - 1]) && isWordCharacter(text[start])) &&
		!(isWordCharacter(text[start + length - 1]) && isWordCharacter(text[start + length]))
	);
}

const wordsOf = (text: string) => text.split(/[^a-z0-9]+/).filter(Boolean);

/** Concatenated words from the start equal the pattern's compact form, never inside a word. */
function startsWithWords(words: readonly string[], name: string) {
	let read = "";
	for (const word of words) {
		read += word;
		if (read.length >= name.length) return read === name;
	}
	return false;
}

function endsWithWords(words: readonly string[], name: string) {
	let read = "";
	for (let index = words.length - 1; index >= 0; index--) {
		read = words[index]! + read;
		if (read.length >= name.length) return read === name;
	}
	return false;
}

function containsWords(words: readonly string[], name: string) {
	for (let start = 0; start < words.length; start++) {
		let read = "";
		for (let index = start; index < words.length; index++) {
			read += words[index]!;
			if (read.length === name.length) {
				if (read === name) return true;
				break;
			}
			if (read.length > name.length) break;
		}
	}
	return false;
}

/**
 * Whether a description matches a store's name or pattern at the chosen position, whole words only and behind a
 * payment processor too: "Steam" covers "Pag*Steam" and "Steam Games", never "Steamworks". An asterisk is part of
 * the match: "Ifd*" covers "IFD *Pizzaria" but not "Ifd Pizzaria". Exact matches the whole normalized description.
 */
export function matchesStorePattern(
	key: string,
	storeName: string,
	position: PatternPosition = DEFAULT_PATTERN_POSITION,
) {
	const text = descriptionKey(key);
	const start = descriptionKey(storeName);
	if (!start) return false;
	if (position === "EXACT") return text === start;
	const name = compact(start);
	if (name.length < 3) return false;
	const candidates = [text, withoutAcquirer(text)];
	return candidates.some(candidate => {
		if (start.includes("*")) {
			if (position === "STARTS")
				return candidate.startsWith(start) && hasWordBoundaries(candidate, 0, start.length);
			if (position === "ENDS") {
				const index = candidate.length - start.length;
				return (
					index >= 0 &&
					candidate.endsWith(start) &&
					hasWordBoundaries(candidate, index, start.length)
				);
			}
			let index = candidate.indexOf(start);
			while (index !== -1) {
				if (hasWordBoundaries(candidate, index, start.length)) return true;
				index = candidate.indexOf(start, index + 1);
			}
			return false;
		}
		const words = wordsOf(candidate);
		if (position === "STARTS") return startsWithWords(words, name);
		if (position === "ENDS") return endsWithWords(words, name);
		return containsWords(words, name);
	});
}

/** Whether a description key starts with a store's name or a pattern, whole words only and behind a processor too. */
export function startsWithStoreName(key: string, storeName: string) {
	return matchesStorePattern(key, storeName, "STARTS");
}
