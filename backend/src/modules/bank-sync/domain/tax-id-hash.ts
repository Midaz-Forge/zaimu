import { createHmac } from "node:crypto";

/** Digits of a CPF, or a CNPJ (alphanumeric since July 2026), without punctuation. Anything else, masks included, is null. */
export function normalizeTaxId(value: string | null | undefined) {
	const plain = value?.replace(/[.\-/\s]/g, "").toUpperCase() ?? "";
	return /^(?:\d{11}|[\dA-Z]{12}\d{2})$/.test(plain) ? plain : null;
}

/**
 * Keyed fingerprint of a person's or company's document: equal documents give equal values, and without
 * `TAX_ID_HASH_KEY` nobody can test documents against a stored one (a plain hash of a CPF is reversible by trying
 * them all). Null, which matches nothing, when the key or a complete document is missing.
 */
export function hashTaxId(value: string | null | undefined, key = process.env.TAX_ID_HASH_KEY) {
	const taxId = normalizeTaxId(value);
	return key && taxId ? createHmac("sha256", key).update(taxId).digest("hex") : null;
}
