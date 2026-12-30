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

/**
 * Whether a description key starts with a store's name or a pattern, whole words only and behind a payment processor
 * too: "Steam" covers "Pag*Steam" and "Steam Games", never "Steamworks". An asterisk is part of the match: "Ifd*"
 * covers "IFD *Pizzaria" but not "Ifd Pizzaria".
 */
export function startsWithStoreName(key: string, storeName: string) {
	const start = descriptionKey(storeName);
	const name = compact(start);
	if (name.length < 3) return false;
	return [key, withoutAcquirer(key)].some(text => {
		if (start.includes("*"))
			return (
				text.startsWith(start) &&
				!(isWordCharacter(start.at(-1)) && isWordCharacter(text[start.length]))
			);
		let read = "";
		for (const word of text.split(/[^a-z0-9]+/)) {
			read += word;
			if (read.length >= name.length) return read === name;
		}
		return false;
	});
}
