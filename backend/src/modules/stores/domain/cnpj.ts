const WEIGHTS = [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
const FORMAT = /^[0-9A-Z]{12}\d{2}$/;

const checkDigit = (characters: string) => {
	const weights = WEIGHTS.slice(WEIGHTS.length - characters.length);
	const sum = weights.reduce(
		(total, weight, index) => total + weight * (characters.charCodeAt(index) - 48),
		0,
	);
	const rest = sum % 11;
	return rest < 2 ? 0 : 11 - rest;
};

/**
 * Canonical CNPJ, numeric or alphanumeric (issued since July 2026), or null for anything else. A CPF is
 * never accepted: only companies identify a store.
 */
export function normalizeCnpj(value: string | null | undefined): string | null {
	const cnpj = value?.toUpperCase().replace(/[.\-/\s]/g, "") ?? "";
	if (!FORMAT.test(cnpj) || /^(.)\1+$/.test(cnpj)) return null;
	const first = checkDigit(cnpj.slice(0, 12));
	return cnpj.endsWith(`${first}${checkDigit(`${cnpj.slice(0, 12)}${first}`)}`) ? cnpj : null;
}

/** Branches of one company share the first eight characters. */
export const cnpjRoot = (cnpj: string) => cnpj.slice(0, 8);
