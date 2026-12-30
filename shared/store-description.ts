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

/** What a user typed as a pattern: "Ifd*", "ifd *" and "Ifd" are the same beginning. */
export const patternKey = (pattern: string) => descriptionKey(pattern).replace(/[* ]+$/, "");

/** A pattern has to point to a store: too short, or a payment processor alone ("Pag*"), would cover many. */
export const isUsablePattern = (pattern: string) =>
	compact(pattern).length >= 3 && withoutAcquirer(`${patternKey(pattern)}*`) !== "";

/**
 * Whether a description key starts with a store's name or a pattern, whole words only and behind a payment processor
 * too: "Steam" covers "Pag*Steam" and "Steam Games", never "Steamworks".
 */
export function startsWithStoreName(key: string, storeName: string) {
	const name = compact(storeName);
	if (name.length < 3) return false;
	return [key, withoutAcquirer(key)].some(text => {
		let start = "";
		for (const word of text.split(/[^a-z0-9]+/)) {
			start += word;
			if (start.length >= name.length) return start === name;
		}
		return false;
	});
}
